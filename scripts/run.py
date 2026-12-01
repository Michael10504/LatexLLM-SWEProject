"""Launch the integrated app using the same Node/npm toolchain as setup.

One command does everything: generate the Prisma client, apply database
migrations, build all workspaces and start the app.

    python scripts/run.py                  # local server + desktop
    python scripts/run.py --server-only    # local server only (e.g. the host of a shared server)
    python scripts/run.py --shared URL     # desktop only, connected to the team's shared server
    python scripts/run.py --shared         # same, using the address saved with setx LTX_SERVER_URL

The shared server's address is deliberately not stored in this public repository.
"""
import argparse
import os
import socket
import subprocess
from pathlib import Path
from setup import ROOT, node_tools

LOCAL_PORT=3443

def saved_server_url():
    """LTX_SERVER_URL from this window, else the value saved with setx (Windows)."""
    value=os.environ.get('LTX_SERVER_URL','').strip()
    if value or os.name!='nt': return value
    try:
        import winreg
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER,'Environment') as key:
            return str(winreg.QueryValueEx(key,'LTX_SERVER_URL')[0]).strip()
    except OSError: return ''

def local_server_running():
    with socket.socket() as probe:
        probe.settimeout(0.5)
        return probe.connect_ex(('127.0.0.1',LOCAL_PORT))==0

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--stub',action='store_true',help='Explicit demo AI, compile and cloud adapters; normal auth still applies')
    parser.add_argument('--stub-compile',action='store_true',help='Use only the demo compiler; keep local AI and cloud live')
    parser.add_argument('--server-only',action='store_true')
    parser.add_argument('--shared',nargs='?',const='',metavar='URL',
                        help='Connect the desktop to a shared server instead of starting a local one '
                             '(default: the address saved with setx LTX_SERVER_URL)')
    args=parser.parse_args()
    node,npm=node_tools()
    environment=os.environ.copy()
    environment['PATH']=str(Path(node).parent)+os.pathsep+environment.get('PATH','')
    environment['npm_config_cache']=str(ROOT/'.cache/npm')
    environment['npm_config_update_notifier']='false'
    environment['npm_config_offline']='true'
    certificate=ROOT/'.cache/windows-roots.pem'
    if certificate.exists(): environment.setdefault('NODE_EXTRA_CA_CERTS',str(certificate))
    if not args.stub:
        environment.update(LTX_STUB_AI='0', LTX_STUB_COMPILE='0', CLOUD_SUMMARY_STUB='0')
        environment.pop('LTX_CLOUD_PROVIDER_NAME', None)
    if args.stub:
        environment.update(LTX_STUB_AI='1',LTX_STUB_COMPILE='1',CLOUD_SUMMARY_STUB='1',
                           LTX_CLOUD_PROVIDER_NAME='DEMO cloud relay (no third-party call)')
    if args.stub_compile:
        environment['LTX_STUB_COMPILE']='1'
    shared=args.shared is not None
    if shared:
        url=(args.shared or saved_server_url()).strip()
        if not url.startswith(('https://','http://')):
            print('Give the shared server address, e.g. python scripts/run.py --shared https://your-team.ngrok-free.app '
                  '(ask the host), or save it once with setx LTX_SERVER_URL "<address>".')
            return 2
        # Applies to this run only, so no setx or new PowerShell window is needed.
        environment['LTX_SERVER_URL']=url
        print(f'Using shared server {url}. If it is not your own server, register a new account there.')
        # The desktop does not use Prisma. Skipping generate also keeps this working on the
        # host's PC, where the running server locks Prisma's engine file (EPERM on Windows).
        steps=[npm+['run','build'], npm+['run','start:desktop']]
    else:
        if local_server_running():
            print(f'A server is already running on 127.0.0.1:{LOCAL_PORT} (for example a --server-only window). '
                  'Stop it first, or open only the app with: python scripts/run.py --shared')
            return 1
        steps=[npm+['run','db:generate'], npm+['run','db:migrate'],
               npm+(['run','start:server'] if args.server_only else ['start'])]
    try:
        for command in steps:
            code=subprocess.call(command,cwd=ROOT,env=environment)
            if code: return code
        return 0
    except KeyboardInterrupt: return 130

if __name__=='__main__': raise SystemExit(main())
