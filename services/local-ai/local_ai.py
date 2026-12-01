"""Offline terminal inference for eight academic editing tasks with automatic offloading."""
import argparse
import gc
import json
import os
from pathlib import Path
import re
import socket
import sys
import time
from runtime.prompts import PROMPTS, schema_for

ROOT = Path(__file__).resolve().parent
TASKS = {
    'notes': 'Extract and organize notes from context',
    'outline': 'Write a section outline',
    'clarity': 'Rewrite for clarity',
    'tone': 'Adjust academic tone',
    'grammar': 'Check grammar',
    'table': 'Insert a table',
    'caption': 'Write a figure caption',
    'latex': 'Fix LaTeX syntax'
}
STRONG_MODEL = 'Qwen3-4B-Q4_K_M.gguf'
MENU = {str(i): task for i, task in enumerate(TASKS, 1)}

def model_for(task):
    return STRONG_MODEL

def check_academic_voice(text):
    # Quoted source language and protected math/citations are not the author's voice.
    prose = re.sub(r'"[^"\n]*"|“[^”\n]*”', '', text)
    if re.search(r'\b(?:I|[Mm]e|[Mm]y|[Mm]ine|[Mm]yself|[Ww]e|[Uu]s|[Oo]ur|[Oo]urs|[Oo]urselves)\b', prose):
        raise ValueError('Academic tone retained first-person wording; result discarded. Try a smaller selection.')

def offline():
    for key in ('HF_HUB_OFFLINE', 'TRANSFORMERS_OFFLINE', 'HF_HUB_DISABLE_TELEMETRY', 'DO_NOT_TRACK'):
        os.environ[key] = '1'
    def denied(*args, **kwargs):
        raise OSError('Network access is disabled for local AI inference.')
    socket.socket.connect = denied
    socket.socket.connect_ex = denied
    socket.create_connection = denied

def validate(task, text):
    if task not in TASKS:
       raise ValueError('Unknown local AI task.')
    if task == 'latex':
        return
    if not isinstance(text, str) or not text.strip():
        raise ValueError('Please select text before running this task.')
    if len(text.split()) > 1000:
        raise ValueError('Selection exceeds 1,000 words. Please select a smaller selection.')

# Everything matched here is hidden from the model and restored byte-for-byte afterwards,
# so dollar signs, math and LaTeX symbols are never rewritten by a local AI task.
# Order matters: escaped symbols (\$, \%) are matched before math, so "\$5 and \$10"
# is not mistaken for inline math.
PROTECTED = re.compile(
    r'\\begin\{(\w+\*?)\}.*?\\end\{\1\}'                     # environments
    r'|\\[$%&#_{}~^\\]'                                       # escaped symbols: \$ \% \& \# \_ \{ \} \~ \^ \\
    r'|\$\$.*?\$\$'                                           # display math $$...$$
    r'|\$(?=\S)(?:\\.|[^$\\\n])*?(?<=\S)\$(?!\d)'             # inline math $...$ (not "$5 and $10")
    r'|\\\[.*?\\\]|\\\(.*?\\\)'                               # \[...\] and \(...\)
    r'|\\(?:cite\w*|ref|eqref|label)\*?(?:\[[^\]]*\])*\{[^}]*\}'
    r'|(?<!\\)%[^\n]*'                                        # LaTeX comments
    r'|[$%&#_~^]+',                                           # any remaining bare symbol, e.g. "$5"
    re.S)
SYMBOLS = '$%&#_~^\\{}'
TOKEN = re.compile(r'PROTECTEDSPAN(\d{4})END')

def protect(text):
    spans = []
    def replace(match):
        token = f'PROTECTEDSPAN{len(spans):04d}END'
        spans.append(match.group())
        return token
    if 'PROTECTEDSPAN' in text:
        raise ValueError('Input contains a reserved protection token.')
    return PROTECTED.sub(replace, text), spans

def symbol_counts(text):
    return {symbol: text.count(symbol) for symbol in SYMBOLS}

def restore(text, spans, exact=True):
    """Put protected spans back. With exact=True every span must appear exactly once."""
    if exact and any(text.count(f'PROTECTEDSPAN{i:04d}END') != 1 for i in range(len(spans))):
        raise ValueError('Model changed protected LaTeX, dollar signs or symbols; result discarded.')
    def put_back(match):
        index = int(match[1])
        if index >= len(spans):
            raise ValueError('Model invented a protection token; result discarded.')
        return spans[index]
    text = TOKEN.sub(put_back, text)
    if 'PROTECTEDSPAN' in text:
        raise ValueError('Model damaged a protection token; result discarded.')
    return text

class Runner:
    def __init__(self, context=4096, max_tokens=1024, gpu_layers=None):
        if not 1 <= context <= 4096 or not 1 <= max_tokens < context:
            raise ValueError('Context must be <=4096 and output tokens must fit inside it.')
        self.context, self.max_tokens, self.gpu_layers = context, max_tokens, gpu_layers
        self.loaded_key = None
        self.actual_gpu_layers = 0
        self.model = None
        self.task = None
        self.offload_plan = None
        self._memory_checked = 0

    def close(self):
        if self.model is not None:
            if hasattr(self.model, 'close'):
                self.model.close()
            self.model = None
        self.task = None
        self.loaded_key = None
        self.actual_gpu_layers = 0
        self.offload_plan = None
        gc.collect()

    def _gpu_memory_ok(self):
        if not self.actual_gpu_layers or self.offload_plan is None:
            return True
        from runtime.vram_policy import gpu_memory, CAP_MIB, RESERVE_MIB
        memory = gpu_memory(self.offload_plan.uuid)
        return (memory is not None and memory['free_mib'] >= RESERVE_MIB
                and memory['used_mib']-self.offload_plan.baseline_used_mib <= CAP_MIB)

    def load(self, task):
        filename = model_for(task)
        paths = [ROOT / filename, ROOT.parent / 'services' / 'local-ai' / filename]
        if model_dir := os.environ.get('LOCAL_AI_MODEL_DIR'):
            paths.insert(0, Path(model_dir).expanduser() / filename)
        path = next((candidate.resolve() for candidate in paths if candidate.is_file()), None)
        if path is None:
            locations = '\n'.join(str(candidate) for candidate in paths)
            raise FileNotFoundError(f'Missing {filename}. Searched:\n{locations}\n'
                                    'Place the file beside local_ai.py or set LOCAL_AI_MODEL_DIR.')
        if self.model is not None and self.loaded_key == str(path):
            if self._gpu_memory_ok():
                self.task = task
                return
            self.close()
        self.close()
        settings = {}
        settings_path = ROOT / 'gpu_settings.json'
        if not settings_path.is_file():
            settings_path = path.with_name('gpu_settings.json')
        if settings_path.is_file():
            settings = json.loads(settings_path.read_text(encoding='utf-8'))
            if 'vulkan_visible_devices' in settings:
                os.environ.setdefault('GGML_VK_VISIBLE_DEVICES', str(settings['vulkan_visible_devices']))
        try:
            from llama_cpp import Llama, llama_supports_gpu_offload
        except (ImportError, OSError, RuntimeError) as exc:
            raise RuntimeError(f'Could not load llama-cpp-python with {sys.executable}. '
                               f'Install the runtime using that interpreter: '
                               f'python -m pip install -r "{ROOT / "requirements.txt"}". {exc}') from exc
        print('Loading local model; preparing CPU/GPU execution...', file=sys.stderr, flush=True)
        supported = llama_supports_gpu_offload()
        from runtime.vram_policy import choose_offload
        plan = choose_offload(path, self.gpu_layers, settings, supported)
        layers = plan.gpu_layers
        print(f'VRAM plan: {layers}/{plan.total_layers} GPU layers; '
              f'free VRAM {plan.free_vram_mib}/{plan.total_vram_mib} MiB; '
              f'estimated {plan.estimated_mib} MiB / available budget {plan.available_budget_mib} MiB. '
              f'{plan.reason}.', file=sys.stderr)
        try:
            self.model = Llama(model_path=str(path), n_ctx=self.context, n_batch=128,
                               n_gpu_layers=layers, offload_kqv=False, op_offload=bool(layers), verbose=False)
        except Exception:
            if not layers:
                raise
            gc.collect()
            print('GPU load failed; retrying entirely on CPU.', file=sys.stderr)
            layers = 0
            plan.gpu_layers = 0
            plan.estimated_mib = 0
            plan.reason = 'GPU load failed; CPU fallback'
            self.model = Llama(model_path=str(path), n_ctx=self.context, n_batch=128,
                               n_gpu_layers=0, offload_kqv=False, op_offload=False, verbose=False)
        self.actual_gpu_layers = layers
        self.offload_plan = plan
        if not self._gpu_memory_ok():
            self.close()
            print('GPU memory changed or exceeded budget during loading; using CPU.', file=sys.stderr)
            self.model = Llama(model_path=str(path), n_ctx=self.context, n_batch=128,
                               n_gpu_layers=0, offload_kqv=False, op_offload=False, verbose=False)
            layers = 0
            plan.gpu_layers = 0
            plan.estimated_mib = 0
            plan.reason = 'Memory changed during loading; CPU fallback'
            self.offload_plan = plan
        self.task, self.loaded_key = task, str(path)
        print(f'Loaded {path.name}: {layers} GPU layers requested; remaining layers on CPU.', file=sys.stderr)

    def run(self, task, text, emit=lambda chunk: None, notes=None, *, compile_log=None, source=None):
        validate(task, text)
        from runtime.latex_tasks import selected_rows, render_table, render_caption, first_error, rule_repair
        repair_line = None
        if task == 'latex':
            diagnostic = first_error(compile_log)
            if diagnostic is None:
                return 'No errors were found in the latest compile log.'
            error, line_number = diagnostic
            if not isinstance(source, str) or not source.strip():
                raise ValueError('Provide the source file identified by the first compile error.')
            lines = source.splitlines(keepends=True)
            if line_number is None or not 1 <= line_number <= len(lines):
                raise ValueError('The first error has no usable line number in the supplied source.')
            repair_line = lines[line_number - 1].rstrip('\r\n')
            replacement = rule_repair(error, repair_line)
            if replacement is not None:
                lines[line_number - 1] = replacement + lines[line_number - 1][len(repair_line):]
                return ''.join(lines)
            text = json.dumps({'error': error, 'line': repair_line})
        if task == 'table':
            rows = selected_rows(text)
            if rows is not None:
                return render_table(rows)
        if notes is not None:
            if task != 'notes' or not isinstance(notes, list) or not notes or any(
                not isinstance(n, dict) or not isinstance(n.get('text'), str) or not n['text'].strip() for n in notes
            ):
                raise ValueError('Notes must contain nonempty text strings for task 1.')
            validate(task, '\n'.join(n['text'] for n in notes))
            if '\n'.join(n['text'] for n in notes) != text:
                raise ValueError('Notes must match the selected text; only the current selection is allowed.')
        if notes is not None:
            text = '\n'.join(n['text'] for n in notes)
        self.load(task)
        masked, spans = protect(text) if task in ('notes', 'outline', 'clarity', 'tone', 'grammar') else (text, [])
        user = masked + '\n/no_think'
        # Explicit Qwen3 ChatML template; suppress hidden reasoning at generation start.
        system = PROMPTS[task]
        if spans and task in ('notes', 'outline'):
            system += (' The passage contains PROTECTEDSPAN tokens standing for math, dollar signs '
                       'or LaTeX symbols. Copy any token you use exactly as written; never write '
                       'dollar signs or LaTeX symbols yourself.')
        demonstration = ''
        if task == 'tone':
            demonstration = ('<|im_start|>user\nI tested the method on 20 samples, but I am not sure it works in other settings.<|im_end|>\n'
                             '<|im_start|>assistant\nThe method was tested on 20 samples, but its performance in other settings remains uncertain.<|im_end|>\n')
        elif task == 'notes':
            demonstration = ('<|im_start|>user\nA campus pilot included 8 participants. Findings were preliminary; causality was not established.<|im_end|>\n'
                             '<|im_start|>assistant\n{"groups":[{"heading":"Campus pilot","notes":["The campus pilot included 8 participants.","Findings were preliminary; causality was not established."]}]}<|im_end|>\n')
        prompt = f'<|im_start|>system\n{system}<|im_end|>\n{demonstration}<|im_start|>user\n{user}<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n'
        if len(self.model.tokenize(prompt.encode('utf-8'))) + self.max_tokens > self.context:
            raise ValueError('Selection exceeds model token capacity. Please select a smaller selection.')
        options = {}
        if task in ('notes', 'outline', 'table', 'latex'):
            from llama_cpp import LlamaGrammar
            options['grammar'] = LlamaGrammar.from_json_schema(json.dumps(schema_for(task)), verbose=False)
        output = ''
        for chunk in self.model(prompt, max_tokens=self.max_tokens, temperature=0,
                                stream=True, stop=['<|im_end|>', '<|im_start|>'], **options):
            if self.actual_gpu_layers and time.monotonic()-self._memory_checked >= 2:
                self._memory_checked = time.monotonic()
                if not self._gpu_memory_ok():
                    raise RuntimeError('GPU memory unavailable or budget exceeded; partial result discarded. Retry on CPU.')
            choice = chunk['choices'][0]
            if choice.get('finish_reason') == 'length':
                raise ValueError('Output token limit reached; result discarded. Use a smaller selection.')
            part = choice.get('text', '')
            output += part
            if task not in ('table', 'caption', 'latex') and part:
                emit(part)
        if not output.strip():
            raise ValueError('Model returned no text.')
        if task == 'table':
            return render_table(json.loads(output)['rows'])
        if task == 'caption':
            return render_caption(output)
        if task == 'latex':
            replacement = json.loads(output)['line']
            if not isinstance(replacement, str) or not replacement.strip() or '\n' in replacement or '\r' in replacement or replacement == repair_line:
                raise ValueError('Model did not return a changed, single-line repair.')
            lines[line_number - 1] = replacement + lines[line_number - 1][len(repair_line):]
            return ''.join(lines)
        if task == 'tone':
            check_academic_voice(output)
        if task in ('clarity', 'tone', 'grammar'):
            output = restore(output, spans)
            # Final guarantee: the rewrite holds exactly the same dollar signs and symbols.
            if symbol_counts(output) != symbol_counts(text):
                raise ValueError('Model changed dollar signs or LaTeX symbols; result discarded.')
        if task in ('notes', 'outline'):
            clean = re.sub(r'^```(?:json)?\s*|\s*```$', '', output.strip())
            # Restore inside the parsed strings so backslashes in spans cannot break the JSON.
            obj = json.loads(clean, object_hook=lambda d: {
                k: [restore(x, spans, exact=False) if isinstance(x, str) else x for x in v]
                if isinstance(v, list) else restore(v, spans, exact=False) if isinstance(v, str) else v
                for k, v in d.items()})
            key, field = ('groups', 'notes') if task == 'notes' else ('sections', 'subsections')
            if not isinstance(obj, dict) or set(obj) != {key} or not isinstance(obj[key], list) or not obj[key]:
                raise ValueError(f'Invalid {task} structure.')
            for section in obj[key]:
                if (not isinstance(section, dict) or set(section) != {'heading', field}
                    or not isinstance(section['heading'], str) or not section['heading'].strip()
                    or not isinstance(section[field], list) or not section[field]
                    or not all(isinstance(x, str) and x.strip() for x in section[field])):
                    raise ValueError(f'Invalid {task} entry.')
            output = json.dumps(obj, ensure_ascii=False, indent=2)
        return output

def as_points(task, output):
    """Render the validated notes/outline JSON as readable points for the editor.

    Runner.run keeps returning JSON so the evaluation scripts can check structure;
    the desktop worker shows this plain-text form instead.
    """
    if task not in ('notes', 'outline'):
        return output
    key, field = ('groups', 'notes') if task == 'notes' else ('sections', 'subsections')
    blocks = []
    for section in json.loads(output)[key]:
        blocks.append('\n'.join([section['heading'].strip()] + [f'- {point.strip()}' for point in section[field]]))
    return '\n\n'.join(blocks) + '\n'

def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--context', type=int, default=4096)
    p.add_argument('--max-tokens', type=int, default=1024)
    p.add_argument('--gpu-layers', type=int, default=None,
                   help='Default: auto-fit free VRAM under 1.5 GB. 0: CPU; -1: full if it fits; N: maximum GPU layers.')
    p.add_argument('--compile-log', type=Path, help='Latest compiler log for Task 8')
    p.add_argument('--source', type=Path, help='Source file identified by the first compiler error')
    p.add_argument('--multiline', action='store_true', help='Accepted for compatibility. Multiline paste is the default.')
    a = p.parse_args()
    offline()
    runner = Runner(a.context, a.max_tokens, a.gpu_layers)
    try:
        while True:
            print('\nLocal AI - tasks 1-8')
            for i, task in MENU.items():
                label = 'Qwen3-4B when inference is needed'
                print(f'{i}. {TASKS[task]} [{label}]')
            choice = input('Choose option (1-8), or q to quit: ').strip()
            if choice.lower() == 'q':
                break
            if choice not in MENU:
                print('Choose a number from 1 to 8.')
                continue
            task = MENU[choice]
            if task == 'latex':
                try:
                    log_path = a.compile_log
                    if log_path is None:
                        path = input('Latest compile log path (Enter if you have no log): ').strip().strip('"')
                        log_path = Path(path) if path else None
                    log = log_path.read_text(encoding='utf-8', errors='replace') if log_path else None
                    from runtime.latex_tasks import first_error
                    diagnostic = first_error(log)
                    source_path = a.source
                    if diagnostic and diagnostic[1] and source_path is None:
                        path = input('Path to the .tex file for the first error: ').strip().strip('"')
                        source_path = Path(path) if path else None
                    source = source_path.read_text(encoding='utf-8') if diagnostic and source_path else None
                    print(runner.run(task, '', compile_log=log, source=source))
                except EOFError:
                    raise
                except Exception as exc:
                    print(f'Error: {exc}\nSource unchanged.')
                continue
            if task == 'notes':
                print('Paste continuous context. Key notes will be extracted and organized by theme.')
            print('Paste selected text, then enter .end on its own line.')
            selection = '\n'.join(iter(input, '.end'))
            print('Running locally. [Cancel: Ctrl+C] Streaming preview (uncommitted):', flush=True)
            try:
                result = runner.run(task, selection, lambda s: print(s, end='', flush=True))
                print('\n\nValidated result:\n' + result)
            except KeyboardInterrupt:
                runner.close()
                print('\033[2J\033[HCancelled. Partial result discarded; document unchanged.')
            except Exception as exc:
                runner.close()
                print(f'\033[2J\033[HError: {exc}\nResult discarded; document unchanged.')
    except (EOFError, KeyboardInterrupt):
        print('\nExiting.')
    finally:
        runner.close()

if __name__ == '__main__':
    main()
