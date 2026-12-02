/** Local frame typography; exported .tex carries the same implementation.
 * The key is read outside the slide group. Reset it for every frame, then
 * apply inside beamer@frameslide so overlays inherit it and neighbors do not.
 * Beamer's existing font families, weights and theme hierarchy are retained. */
export const BEAMER_FRAME_FONT_PREAMBLE=String.raw`
% AxiomaTeX per-slide font size (portable with exported source).
\makeatletter
\@ifclassloaded{beamer}{%
\@ifundefined{AxiomaTeXSetFrameSize}{%
  \newcommand{\AxiomaTeXSetFrameSize}[1]{%
    \def\normalsize{\fontsize{#1}{\dimexpr#1pt*6/5\relax}\selectfont}%
    \def\small{\fontsize{\dimexpr#1pt*9/10\relax}{\dimexpr#1pt*27/25\relax}\selectfont}%
    \def\footnotesize{\fontsize{\dimexpr#1pt*4/5\relax}{\dimexpr#1pt*24/25\relax}\selectfont}%
    \def\scriptsize{\fontsize{\dimexpr#1pt*7/10\relax}{\dimexpr#1pt*21/25\relax}\selectfont}%
    \def\tiny{\fontsize{\dimexpr#1pt/2\relax}{\dimexpr#1pt*3/5\relax}\selectfont}%
    \def\Tiny{\fontsize{\dimexpr#1pt*2/5\relax}{\dimexpr#1pt/2\relax}\selectfont}%
    \def\large{\fontsize{\dimexpr#1pt*6/5\relax}{\dimexpr#1pt*36/25\relax}\selectfont}%
    \def\Large{\fontsize{\dimexpr#1pt*36/25\relax}{\dimexpr#1pt*43/25\relax}\selectfont}%
    \def\LARGE{\fontsize{\dimexpr#1pt*43/25\relax}{\dimexpr#1pt*52/25\relax}\selectfont}%
    \def\huge{\fontsize{\dimexpr#1pt*52/25\relax}{\dimexpr#1pt*5/2\relax}\selectfont}%
    \def\Huge{\fontsize{\dimexpr#1pt*5/2\relax}{\dimexpr#1pt*3\relax}\selectfont}%
    \normalsize
  }%
  \let\AxiomaTeXFrameSize\@empty
  \define@key{beamerframe}{axiomfontsize}{\def\AxiomaTeXFrameSize{#1}}%
  \pretocmd{\beamer@@@@frame}{\let\AxiomaTeXFrameSize\@empty}{}{\PackageError{AxiomaTeX}{Cannot initialize per-slide typography}{Use the bundled Beamer version.}}%
  \AtBeginEnvironment{beamer@frameslide}{%
    \ifx\AxiomaTeXFrameSize\@empty\else
      \expandafter\AxiomaTeXSetFrameSize\expandafter{\AxiomaTeXFrameSize}%
    \fi
  }%
}{}
}{}
\makeatother
`;
