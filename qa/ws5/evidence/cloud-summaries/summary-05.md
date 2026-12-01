Based on the provided academic paper, here is a summary of the research:

### **Research Questions**
The study investigates the impact of Large Language Models (LLMs), such as ChatGPT, on academic writing through three primary research questions:
1. **RQ1:** Has the linguistic style of academic writing changed before and after the ChatGPT era? If so, what changes have occurred?
2. **RQ2:** Are there differences in writing style changes between non-native English-speaking scholars (NNESs) and native English-speaking scholars (NESs)? If so, what are the differences?
3. **RQ3:** What are the differences in writing style variations between disciplines?

---

### **Methods**
* **Data Collection:** The researchers collected metadata on 1,582,837 articles published on arXiv between 2014 and 2023 via Kaggle. After filtering out missing data, short abstracts (fewer than 50 words), and excluding December 2022 to account for short-term diffusion transitions, a total of **905,057 abstracts** were retained. The data was narrowed down to **823,798 abstracts** across three core disciplines: Computer Science, Physics, and Mathematics (representing over 91% of the dataset).
* **Author Language Classification:** Authors were categorized into NESs (e.g., UK, US, Canada, Australia, New Zealand) and NNESs (e.g., China, Japan, France, Germany, India) based on the common spoken language of the country where they published the most papers, using the OpenAlex API.
* **Linguistic Measurement Framework:** Writing style was evaluated across multiple levels using established tools (TAALES, TAALED, TAACS, TAASSC, TAACO, and Textblob):
  * *Word-level:* Lexical complexity (density, diversity via MATTR50, and sophistication via COCA-Academic), alongside LLM-preferred adjectives and adverbs.
  * *Phrase-level:* Cohesion (lexical overlap, semantic overlap via LSA, and connectives) and readability (New Dale-Chall and Flesch Reading Ease scores).
  * *Sentence-level:* Syntactic complexity (sentence length, clause length, T-units) and sentiment analysis (polarity and objectivity).
* **Statistical Analysis:** Used linear regression models (comparing 2014–2022 trends to predict 2023 values), calculating residuals, and performing two-sample Kolmogorov–Smirnov (KS) tests.

---

### **Main Results**
1. **Overall Writing Style Changes (RQ1):**
   * Following the release of ChatGPT, there was a sharp increase in **new words** (technical vocabulary) and **LLM-preferred words** (frequent adjectives and adverbs like *intricate*, *comprehensive*, *primarily*, *thoroughly*).
   * Lexical density and average word length increased, while **syntactic complexity declined** (indicating simplified sentence structures).
   * **Readability decreased** significantly (e.g., a -5.6% decline in Flesch Reading Ease score in 2023), and cohesion indicators like basic connectives and lexical overlap dropped, suggesting weakened logical transitions between sentences.
   * Objectivity and polarity showed a steady increase over time, with a marked acceleration in objectivity post-ChatGPT.

2. **Differences Between NNESs and NESs (RQ2):**
   * Historically, NESs demonstrated higher lexical complexity and cohesion. However, **these stylistic gaps noticeably narrowed** following the introduction of ChatGPT.
   * NNESs showed more pronounced changes in writing style, particularly in Computer Science, indicating a greater reliance on LLMs to overcome language barriers, improve fluency, and align with NES writing standards.

3. **Disciplinary Variations (RQ3):**
   * **Computer Science** exhibited the most pronounced stylistic changes, a massive surge in new terminology (e.g., *gpt-3.5-turbo*, *controlnet*), and higher adoption of LLM-preferred words. 
   * **Physics** showed moderate increases in LLM-preferred words and new technical terms (e.g., *LK-99*).
   * **Mathematics** remained largely stable with minimal changes in writing style or new terminology, reflecting its focus on theoretical derivation rather than descriptive tasks.

---

### **Limitations**
1. The analysis focused exclusively on **preprint abstracts** from arXiv, which cannot fully represent the characteristics of full-text academic writing.
2. Author linguistic backgrounds were inferred based on the first author's primary country of affiliation, which overlooks the potential linguistic influences of co-authors or historical institutional mobility.
3. Although the study demonstrates widespread correlations between LLM adoption and shifts in academic writing style, establishing a strict **causal relationship** requires further validation through inference and parameter testing.

---

### **Conclusion**
The study demonstrates that the release of ChatGPT has significantly impacted academic writing styles across arXiv abstracts. Following the advent of LLMs, abstracts exhibited higher lexical complexity, increased usage of LLM-preferred descriptive words, and simplified sentence structures, alongside a decline in readability and basic connectives. Non-native English speakers and researchers in Computer Science experienced the most pronounced shifts, suggesting that LLMs are heavily utilized in these domains to enhance fluency and bridge language barriers.