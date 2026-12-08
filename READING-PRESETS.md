# Reading presets: reasoning and sources for 1.21.2

The four study presets—plus the **AxiomaTeX default** card and a **Reset to default reading setup** button—are in **Appearance → Reading presets**. One click applies a complete, editable setup. The six standard appearance presets (**AxiomaTeX default**, **Default 1**, **Default 2**, **Dark 1**, **Dark 2**, and **Light**) and named custom themes remain available. The in-app introduction is “Choose what is easiest for you to read.” This document records the design reasoning and original sources; the application does not include a separate evidence panel.

| Preset | Interface | Live and rendered prose | Mathematical symbols | PDF prose | Surface |
|---|---|---|---|---|---|
| Study Serif | TeX Gyre Heros, 13 px | TeX Gyre Schola, 22 px | Document font, Latin Modern by default | TeX Gyre Schola | Warm ivory |
| Study Sans | TeX Gyre Heros, 13 px | TeX Gyre Heros, 21 px | Document font, Latin Modern by default | TeX Gyre Heros | Cool pale gray |
| Study Large | DejaVu Sans, 14 px | TeX Gyre Pagella, 26 px | Document font, Latin Modern by default | TeX Gyre Pagella | White |
| Study Evening | Latin Modern Sans, 13 px | TeX Gyre Termes, 23 px | Document font, Latin Modern by default | TeX Gyre Termes | Dark blue-gray |

All families are bundled for offline use. The exact sizes and colors are design choices, not values shown in a trial to improve retention. None of these combinations has been experimentally validated for learning mathematics or physics. No selected font is claimed to be a scientifically proven “best” font for memory. The study presets preserve a conventional mathematical family rather than introduce unfamiliar symbol shapes.

Main interface and Live text have at least 7:1 calculated sRGB contrast; secondary text and links have at least 4.5:1 against their associated surfaces. PDF automatic ink uses readable black or white. Existing user-selected low-contrast custom colors are still allowed.

Live size controls on-screen prose and the base scaling of rendered expressions. PDF base font size, paper dimensions, margins and line spacing remain per-document settings, so selecting a reading preset does not silently reflow a document by changing its geometry. Beamer designs remain per-deck settings. Render documents keep exported typography and layout in their complete LaTeX source. Explicit LaTeX commands, mathematical font packages and per-callout styling remain available.

## What research supports

- **Size and legibility:** Legge, G. E., & Bigelow, C. A. (2011), *Does print size matter for reading? A review of findings from vision science and typography*, Journal of Vision, 11(5), 8. Physical letter size and viewing distance matter, and there is a range supporting fluent reading. This informs adjustable size rather than one universal pixel value. [Original paper](https://doi.org/10.1167/11.5.8).
- **Familiarity:** Nedeljković, U., Jovančić, K., & Pušnik, N. (2020), *You read best what you read most: An eye tracking study*, Journal of Eye Movement Research, 13(2). Familiarity affected reading speed. Offering familiar serif/sans serif alternatives is our design inference, not evidence that these particular fonts improve mathematical retention. [Original paper](https://doi.org/10.16910/jemr.13.2.9).
- **Avoid artificial difficulty:** Taylor, A., Sanson, M., Burnell, R., Wade, K. A., & Garry, M. (2020), *Disfluent difficulties are not desirable difficulties: the (lack of) effect of Sans Forgetica on memory*, Memory, 28(7), 850–857. Four experiments found no memory benefit from this deliberately difficult font, with some impairment. [Original paper](https://doi.org/10.1080/09658211.2020.1758726).
- **Memory claims need limits:** Chang, M., & Brainerd, C. J. (2022), *Association and dissociation between judgments of learning and memory: A Meta-analysis of the font size effect*, Metacognition and Learning, 17, 443–476. The small memory effect depended on study conditions, including brief unrelated-word-list tasks. It does not establish that these presets improve retention of mathematical explanations. [Original article, with correction linked by publisher](https://doi.org/10.1007/s11409-021-09287-3).
- **Contrast and spacing:** W3C's [Contrast (Minimum)](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) and [Visual Presentation](https://www.w3.org/WAI/WCAG22/Understanding/visual-presentation.html) guidance informs legibility and user control. The existing generous Live spacing is retained. This is accessibility guidance, not a memory intervention or a claim of application-wide WCAG conformance.

The warm and dark variants offer preference choices; neither paper tint nor dark mode is claimed to enhance memory. Adjust to your display, surroundings and vision. The **Live → Rendered prose font** setting can be returned to **Use document fonts**, **AxiomaTeX default** restores the default mauve look, and **Default 1** restores the classic cream/green look.

## The twelve Beamer style presets

The twelve one-click styles are Madrid, Cambridge US, Boadilla, Berkeley, Ann Arbor, Singapore, Warsaw, Berlin, Copenhagen, Darmstadt, Frankfurt and Montpellier. They are the actual standard designs already distributed in the bundled Beamer resource archive; no external theme download is needed. The Minimal theme remains available in the theme dropdown. Each preset has a preview generated by the bundled PDFLaTeX engine. Applying a style preserves frames, user declarations, document geometry, font choices and per-slide font overrides. The Copenhagen footer uses its native slide counter to avoid duplicate numbering.
