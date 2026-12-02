/** Repeatable, non-comment-heavy traditional document used for Render profiling. */
export function longRenderDocument({sections=160,edit='',contents=true}={}) {
  const r=String.raw,lines=[r`\documentclass[11pt]{article}`,r`\usepackage[T1]{fontenc}`,r`\usepackage[utf8]{inputenc}`,
    r`\usepackage{lmodern,amsmath,amssymb,amsthm,mathtools,graphicx,xcolor,array,verbatim,textcomp,natbib,microtype}`,
    r`\usepackage[paperwidth=170mm,paperheight=240mm,margin=18mm]{geometry}`,r`\newtheorem{proposition}{Proposition}[section]`,
    r`\newcommand{\Expectation}[1]{\left\langle #1\right\rangle}`,r`\title{Long research manuscript}`,r`\author{Research author}`,r`\date{}`,r`\begin{document}`,r`\maketitle`];
  if(contents)lines.push(r`\tableofcontents`,r`\clearpage`);
  for(let s=1;s<=sections;s++) {
    lines.push(r`\section{Study `+s+'}',r`\label{sec:study-`+s+'}',`Study ${s} develops the same calculation with independent observations.`);
    for(let p=0;p<6;p++) {
      lines.push(`Paragraph ${s}.${p+1}. The recorded trajectory retains its previous direction.`,
        'We use a conditional expectation to separate the effect of memory.',
        'The comparison uses the same scale and preserves every observation.',
        'This description relates local computations to the complete model.',
        'The assumptions distinguish the initial state from later increments.',
        `The evidence in Section~\\ref{sec:study-${s===sections?1:s+1}} is also relevant.`,
        `The estimate $\\Expectation{X_n^2}=n+${s}$ uses the stated convention.`, '');
    }
    lines.push(r`\begin{equation}`,r`\Expectation{X_n^2}=n+\frac{n(n-1)}{2n+1}\label{eq:study-`+s+'}',r`\end{equation}`,
      `Equation~\\eqref{eq:study-${s}} records the result for study ${s}.`, '');
  }
  lines.push(edit||'Final marker: unchanged manuscript.',r`\end{document}`,'');return lines.join('\n');
}
