# Package workflow correction — v31

## Finding and scope

The comma-separated package function was not removed in 1.19. The package parser and native package manager were byte-identical in the supplied 1.18 and 1.19 sources. The same six actual-application checks pass against both read-only releases and 1.20. Their `amsmath, hyperref, relsize` example PDFs render to identical PNG bytes at a 1,200-pixel longest side; see `comparison.json`.

The reproduced problem is the historic mirror fallback delay. Previously, one unavailable repository could hold the next repository behind its 45-second request timeout. With three unavailable mirrors ahead of a working fourth mirror, that could delay the fourth attempt by about 135 seconds. Controlled fixtures demonstrate this ordering in both 1.18 and 1.19 before the production edit. This is a longstanding delay, not evidence that 1.19 removed package installation.

Only `desktop/tex-packages.cjs` changes in production for this correction. Names parsing, LaTeX preamble generation, Native IPC, package/cache formats, resource resolution, rendering architecture, and existing feature availability remain in place.

## Corrected fallback

The same four pinned HTTPS TeX Live 2023 repositories remain. One mirror starts immediately, and another is scheduled after 1.5 seconds while earlier work is pending. Immediate failures advance to the next mirror immediately. There are at most four mirror attempts: catalogue attempts each request the body and checksum, so at most eight catalogue HTTP requests; an individual package archive has at most four HTTP requests.

A mirror cannot win before its catalogue or archive passes the existing SHA-512 validation. The winner cancels other attempts; failure of either catalogue request cancels its paired request. Only the verified winner writes the cache. Late responses cannot overwrite that selection. Stream size limits, per-request 45-second timeout, archive/decompression limits, path and symlink checks, unsupported-engine errors, the frozen distribution generation, and installed-resource verification remain enforced.

The delay interval is not a guaranteed total installation time. Installation may need catalogue decompression, multiple package dependencies, network transfers, verification, and disk writes. A 45-second request limit is not a 45-second whole-installation promise.

## Evidence

| Evidence | Result |
| --- | --- |
| `baseline-1.18-fallback.json` | Healthy fourth mirror started at 187 ms after three controlled 60 ms timeouts. |
| `baseline-1.19-fallback.json` | Healthy fourth mirror started at 186 ms after three controlled 60 ms timeouts. |
| `corrected-fallback.json` | With a deliberately scaled 5 ms hedge interval, the fourth mirror started at 19 ms while the first was still pending; the complete fixture installed successfully. These are controlled test timings, not product speed promises. |
| `node-tests.txt` | 48 focused Node checks pass, including ten new network/cancellation checks plus existing parser, resource, integrity, and cache tests. |
| `app/report.json` | Six application/controller/actual PDFLaTeX checks pass on 1.20. |
| `app-1.19/report.json` | The same six checks pass on read-only 1.19. |
| `app-1.18/report.json` | The same six checks pass on read-only 1.18. |
| `comparison.json` | All three versions have the same exact-example PDF raster SHA-256, no page errors, and no external browser requests. |
| `real-network/report.json` | Actual approved-mirror download succeeded for official `relsize` and its `type1cm` dependency in 20.964 seconds, using an explicitly shorter 12-second diagnostic request timeout. No proxy, repository, checksum, or security override was used. |
| `real-network/provenance.json` | Original verified catalogue SHA-512, archive hashes, resource hashes, revisions, repository URLs, and package license metadata. Downloaded source payloads and work caches are not distributed in this evidence directory. |

The application checks cover malformed names without losing saved source/preamble; fully offline bundled `amsmath` and `hyperref`; a first-install failure with an actionable retry and retained declaration; successful checksum-verified fixture installation plus dependency resolution by the real compiler; offline restart using verified installed files; and the exact `amsmath, hyperref, relsize` example using the official downloaded resources. PDFs, screenshots, and compiler result logs are retained in the corresponding application folders. The application tests use an explicit local Native bridge and a real filesystem VaultStore, not Windows dialogs or a Windows machine. They are functional checks, not browser performance measurements.

An early harness rerun reused a fixed-path fixture cache and could not reproduce a cold failure; that test setup was corrected to use unique `/tmp` directories. Another early fixture mixed a retained shared package declaration with a replacement cache lacking that package. Final comparisons use an explicitly local note context. Neither fixture issue was treated as a production package defect.

## Bundled, installed, and unsupported resources

`amsmath.sty` is in the embedded TeX index. `hyperref` is supplied from the existing locally bundled and hash-verified resource archive. Neither needs a new network installation in the tested workflow. `relsize.sty` is not in that built-in index; its first installation uses the native manager, after which its verified files work offline. The real downloaded resources used here are `relsize.sty` (15,542 bytes) and `type1cm.sty` (7,035 bytes).

This does not add arbitrary TeX engine or executable support. Packages requiring another engine or an external program keep their existing errors. Reachability of a usable historic mirror, package availability in the frozen distribution, and compatibility with the embedded PDFLaTeX still matter. The CTAN package page identifies `relsize` and its relative-size commands: <https://ctan.org/pkg/relsize>.

## Reproduction

Run the focused checks with:

```sh
node --test tests/package-network-v31.test.cjs tests/tex-packages-v14.test.cjs tests/packages-preamble-v14.test.mjs tests/note-resources-v14.test.mjs
node tools/probe-package-fallback-v31.cjs
```

The deterministic probe accepts `AXIOM_PACKAGE_SOURCE` pointing to a read-only comparison source tree and `AXIOM_PACKAGE_PROBE_OUTPUT` for its JSON report.

For the actual network check, run `node tools/probe-real-packages-v31.cjs`. It creates a unique temporary work cache and reports its path; `AXIOM_PACKAGE_TEST_CACHE` may instead select an existing dedicated test cache. It only contacts the application's existing pinned repositories. It intentionally fails visibly if those repositories cannot be reached or verified.

Run `node tools/test-packages-app-v31.mjs` with `AXIOM_TEST_CHROMIUM` pointing to the test browser. Its first five checks are deterministic and need no internet. Set `AXIOM_RELSIZE_CACHE` to the verified work-cache path returned by the network probe to enable the sixth check. `AXIOM_PACKAGE_SOURCE` selects an alternate source tree and `AXIOM_PACKAGE_APP_OUTPUT` selects a separate evidence folder. The browser blocks external requests; downloaded resources enter only through the explicitly configured native test cache. Temporary fixture vaults are removed after the run.
