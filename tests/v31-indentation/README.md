# Environment insertion regression evidence

`before-fix.tap` records the eight new tests run before the production change: five toolbar-insertion regressions failed, while the three preservation and typed-Enter controls passed. It is intentional baseline evidence, not a current validation result. `after-fix.tap` records all 45 targeted tests passing after the change.

`baseline-comparison.json` records the actual 1.18, 1.19 and corrected 1.20 insertion results and source-module hashes. The toolbar modules in 1.18 and 1.19 were identical. Their environment shortcut inserted a literal closing line at column zero; the typed begin-plus-Enter path already preserved the opening line's indentation.

The correction applies the current line's exact tab/space prefix only to new simple environment-wrapper lines. It preserves selected source bytes, relative wrapper indentation, saved shortcut definitions, arbitrary custom templates and existing document formatting. The existing pane insertion path continues to own source limits, history and persistence.

`browser-report.json`, when present, records full application Source/Live interaction checks. That harness uses the production editor, shortcut manager, undo and source-limit paths with an in-memory Native vault. Compiler startup is held; these editor checks do not claim PDF compilation or native filesystem execution.

The browser gate also exposed an independent Live composition bug: a synthetic `beforeinput` paragraph event marked as composing bypassed assistance but reached the fallback newline insertion. `baseline119-composition/browser-report.json` reproduces that same source mutation against the unchanged 1.19 application; its Source control passes. `before-composition-fix/browser-report.json` records the identical Live failure in 1.20 before the composition guard. These two reports are intentional failing baseline evidence. The tests exercise browser composition event handling, not a native operating-system input method.
