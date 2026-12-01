Based on the provided academic paper, here is a summary of the research:

### **Research Question**
The study investigates how widespread the usage of Large Language Models (LLMs) like ChatGPT is in scholarly academic writing, specifically within the field of biomedical research (as indexed by PubMed). It questions whether technological advances like LLMs leave a distinct footprint on scientific writing, and whether the nature and magnitude of these changes are comparable to previous shifts in scholarly writing caused by major world events (such as the COVID-19 pandemic) or changing research topics.

### **Methods**
* **Dataset:** The researchers analyzed a corpus of over 15.1 million English-language PubMed abstracts published between 2010 and 2024 (extracted from a total of ~24.8 million downloaded abstracts after filtering out non-complete abstracts and contaminating strings).
* **Excess Word & Vocabulary Analysis:** They computed a binary word occurrence matrix ($15.1\text{ M} \times 273\text{ K}$) and tracked word frequency changes over time. 
* **Counterfactual Projections:** To quantify the unusual increase in word usage in 2023–2024, they calculated counterfactual expected frequencies using a linear extrapolation of word frequencies from 2021 and 2022.
* **Excess Usage Measures:** They used the "excess frequency gap" ($\delta = p - q$) and the "excess frequency ratio" ($r = p/q$) to identify words heavily over-used after the release of ChatGPT.
* **Manual Annotation & Grouping:** Excess words were manually categorized into content vs. style words, and parts of speech (nouns, verbs, adjectives). They created marker word sets (rare and common style word groups) to establish a lower bound on LLM usage, both globally and across different subcorpora (fields, countries, journals, and inferred author genders).

### **Main Results**
* **Abrupt Style Shift:** Following the introduction of ChatGPT in late 2022, biomedical abstracts experienced an unprecedented surge in specific "style words" (verbs and adjectives favored by LLMs, such as *delves*, *underscores*, *showcasing*, *crucial*, and *potential*), contrasting with previous historical shifts which were driven primarily by content-related nouns (e.g., *ebola*, *covid*).
* **Lower Bound of LLM Usage:** By combining multiple marker words into rare and common sets, the authors calculated that **at least 13.5% of all 2024 PubMed abstracts** went through an LLM (translating to roughly $\ge 200,000$ papers per year). This lower bound is more than double the size of the COVID-related literature peak in 2021 ($\Delta = 0.069$).
* **Subcorpus Heterogeneity:** LLM usage estimates varied drastically across different subsets:
  * **Fields:** Computational fields and bioinformatics showed higher adoption ($\Delta \approx 0.20$).
  * **Countries:** Non-native English-speaking countries showed much higher lower bounds (e.g., China, South Korea, and Taiwan at $\Delta \approx 0.20$) compared to some English-speaking countries like the UK and Australia ($\Delta \approx 0.05$).
  * **Journals:** Open-access journals showed high lower bounds (e.g., *Sensors* at $0.25$, *Cureus* at $0.20$, and MDPI/Frontiers group averages around $0.20–0.21$), whereas highly selective prestige journals like *Nature, Science, and Cell* had much lower estimates ($\Delta = 0.07$). 
  * **Intersections:** Specific subcorpora, such as papers from South Korea published in *Sensors* or computational papers from China, reached lower bounds of $34\%$ to $41\%$, with localized t-SNE embedding clusters reaching up to $50\%$.

### **Limitations**
* **Lower Bound Nature:** The method only provides a conservative lower bound; abstracts that were processed by an LLM but do not contain any of the selected marker words are missed, meaning actual LLM usage is likely higher.
* **Censoring and Native Speakers:** Native English speakers might use LLMs equally often but be better at noticing and actively removing unnatural style words, rendering their usage undetectable by word-based frequency analysis.
* **Publication Timelines:** Faster turnaround times or shorter publication cycles in certain fields or open-access journals allow LLM-induced changes to appear earlier than in thoroughly reviewed, high-prestige journals.
* **Confounding Causes:** The approach cannot separate direct LLM usage from humans adopting and borrowing LLM-preferred words into their own writing.
* **Gender Inferences:** Inferred author genders relied on first names via an approximate package with limited US-based training data, resulting in gender identification for only 55% of authors.

### **Conclusion**
The effect of LLMs on scientific writing is unprecedented in both quality and quantity, vastly surpassing the vocabulary shifts seen during the COVID-19 pandemic. Because LLM usage can be well-disguised, the true extent of adoption is likely higher than the measured lower bound of 13.5%. This pervasive integration highlights the urgent need for the academic community to reassess, monitor, and update policies regarding LLM usage in scholarly writing, peer review, and publishing.