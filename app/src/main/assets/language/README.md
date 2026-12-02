# Offline English resources

AxiomaTeX uses genuine dictionary definitions and spelling data, with no online
dictionary requests and no generated definitions. The English tools run in a
shared web worker; document text remains on the device.

## Dictionary

Princeton WordNet 3.0: 147,306 indexed terms and 117,659 distinct senses, including
nouns, verbs, adjectives, adverbs and phrases. Alphabetic JSON shards preserve
the original sense order and coverage, with the documented local terminology
adjustment below. Inflection
exceptions and fallback morphology support words such as “children” and
“running”. Unknown terms report that no entry was found. This is a general
English lexical database, not a specialist encyclopedia or a complete list of
function words.

The local terminology policy gives geological synset `n14880960` the descriptive
headword **dark volcanic glass**, retaining its original geological definition
and sense identity. Two illustrative gloss occurrences (`n08291582` and
`a01355746`) use that description as well. The corresponding upstream spelling
alias is omitted once from each locale; its descriptive replacement consists
of ordinary English words. This is a small, disclosed adaptation of the data,
not an exact reproduction of every upstream headword, synonym, or gloss.
`PROVENANCE.json` identifies the modified resources and retains their original
projection hashes alongside the current hashes. All original copyright and
license notices remain unchanged.

Official release and license:

- https://wordnetcode.princeton.edu/3.0/WordNet-3.0.tar.gz
- https://wordnet.princeton.edu/license-and-commercial-use
- Original copyright and terms: `licenses/WordNet-3.0.txt`.

## Spelling

SCOWL 2020.12.07 normal English Hunspell dictionaries, distributed as the pinned
`dictionary-en@4.0.0` and `dictionary-en-gb@3.0.0` packages by wooorm/dictionaries.
The UK choice uses the British **-ise** variant, to encourage consistent spelling.
Both have the complete original MIT/BSD notices in `licenses/en-US.txt` and
`licenses/en-GB.txt`. Upstream: https://github.com/wooorm/dictionaries and
http://wordlist.aspell.net/ .

Spell checking uses `nspell@2.1.5` (MIT, Titus Wormer) and `is-buffer@2.0.5` (MIT,
Feross Aboukhadijeh), with their licenses included. The static `nspell.mjs` bundle
preserves upstream source function bodies in CommonJS wrappers and exports a
single ESM entry point; it uses no eval or production npm dependency.
https://github.com/wooorm/nspell

The tokenizer checks English prose while omitting LaTeX declarations, comments,
mathematics, command names, common non-prose command arguments, verbatim/code,
URLs, attachment paths, identifiers and wiki-link targets. Common text formatting
commands, theorem/proof prose and Beamer frame prose remain checkable. Custom
macros with unknown argument contracts are conservatively omitted. Scientific
terms and proper names can be added to the user's personal dictionary.

Spelling corrections are suggestions requiring a user click. The panel shows up
to 300 issues from the first 50,000 prose words / 2,000,000 source characters and
explicitly reports truncation. Each replacement verifies vault, note, Beamer
frame and exact source snapshot before applying its source offset. The checker
never adds spans or spellcheck markup to the Live editor.

## Reproduction and integrity

Run `python3 tools/bundle-language-v15.py --cache /path/to/download-cache` from
the source project. The script downloads only if an archive is absent, verifies
all upstream SHA-256 values, converts the original data, reapplies the
deterministic `tools/language_terminology_v29.py` postprocessor, and writes
`PROVENANCE.json` with byte counts and hashes for every redistributed file.
Upstream npm tarballs were additionally checked against their registry-published
SHA-512 integrity during initial preparation. Bundled archives are not required
at application runtime.
