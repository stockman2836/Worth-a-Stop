# Frozen visitor-page audit

These are complete, compressed HTML responses from public official museum visitor pages, decoded as UTF-8 by the production HTML loader. The manifest records requested/final URLs, retrieval timestamps, decoded sizes and SHA-256 hashes. The filenames identify the decoded HTML hash. JavaScript and external resources were not executed or downloaded.

Sources were captured on 1 December 2026 using the production anonymous visitor reader and its normal origin, size, timeout and referral limits:

- [Slovenské národné múzeum](https://www.snm.sk/navsteva-snm/vstupne)
- [Národní muzeum](https://www.nm.cz/navstivte-nas/vstupenky)
- [Tokyo National Museum](https://www.tnm.jp/modules/r_free_page/index.php?id=113)

SNM's published ticket-provider request encountered a blocked cross-origin redirect. Its recorded failure is replayed rather than bypassed or replaced with a successful response. These historical responses are not current tariffs or proof that a page applies to a particular mapped venue or trip date.

`index.json` contains eight manually reviewed passages and three reviewed navigation passages that should not be selected as admission information. Review labels are outside production code and are never sent to the model. Context strings identify published headings which must remain with a passage: the Japanese free-entry conditions depend on audience headings. An unknown declared source language (`und`) is reported separately from text retention; it is not guessed from the annotation language.

The audit checks the existing website quote reader after source discovery. It does not evaluate OSM website identity, full table/Offer accuracy, complete publication coverage, browser rendering or the precision of every unreviewed output. Other returned paragraphs are retained for inspection but are not automatically counted as false positives.

Evaluation is offline with respect to publishers: gzip integrity and reviewed text/context are checked before any inference. Only the optional local model receives selected paragraph candidates. Unrecorded follow-up URLs are reported and never fetched. Dates in quoted results remain the capture dates.

Returned facts may carry a separate `context` array of published headings. The audit verifies the body against visible source text and each context item against a heading on that same page; required review context may occur in that array or the unchanged body. Candidate extraction uses section coverage, so a long transport section cannot occupy every slot before admission sections are considered. No snapshot or review label was changed for the reader updates. The context-only follow-up retained 9/24 reviewed conditions; after supporting longer conditions, enrichment beside ordinary quotes and more than three selected quotes, that enrichment result was 20/24 with two reviewed navigation outputs. An earlier enrichment run retained 19/24 with none. That version failed the complete audit because classification missed conditions and sometimes selected unrelated text. These results cover a small reviewed subset, not exhaustive precision or recall.

The next classifier update removed random IDs from model input and shortened the service-classification instruction. The unchanged corpus passed ten rounds (80/80 reviewed conditions, zero reviewed navigation selections, invalid citations or unrecorded requests); each page returned the same full ordered quote set in all ten rounds. `quoteRepeatability` and `summary.unstableQuoteCases` expose changes to returned sets separately from reviewed retention. Stable output does not establish correctness for unreviewed text, unseen publishers or venue applicability. An earlier ID-only ablation still selected one reviewed transport passage, so stable inputs alone did not resolve classification quality.

To capture a new batch, run `npm run ai:pages:capture -- <url> ...`. It writes content-addressed snapshots and `capture-index.json` under `.cache/visitor-pages`; it does not overwrite these fixtures. Review new source text independently, copy the required gzip files, and update the manifest's capture metadata and labels deliberately. Do not edit HTML or remove failing reviewed conditions to make the audit pass.
