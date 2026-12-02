import {insertBeamerFrame} from './beamer-model.mjs';

/** Starting points are ordinary editable LaTeX; they never own a frame after insertion. */
export const BEAMER_LAYOUTS=Object.freeze([
  {id:'two-columns',name:'Two columns',description:'Explain two connected ideas side by side.',title:'Two perspectives',body:String.raw`\begin{columns}[T,onlytextwidth]
  \begin{column}{0.48\textwidth}
    \begin{block}{First idea}
      State the first idea and its evidence.
    \end{block}
  \end{column}
  \begin{column}{0.48\textwidth}
    \begin{block}{Second idea}
      Explain the connection or contrast.
    \end{block}
  \end{column}
\end{columns}`},
  {id:'theorem-proof',name:'Theorem and proof',description:'State a result and give its essential argument.',title:'A result and its proof',body:String.raw`\begin{theorem}
  For every real number $x$, we have $x^2 \geq 0$.
\end{theorem}
\begin{proof}
  If $x \geq 0$, the product $x\cdot x$ is nonnegative.
  If $x<0$, use $x^2=(-x)^2$.
\end{proof}`},
  {id:'image-caption',name:'Image and caption',description:'A figure area with space for one clear takeaway.',title:'A figure and its meaning',body:String.raw`\begin{figure}
  \centering
  % Replace this placeholder with \includegraphics[width=.8\linewidth]{attachments/your-image.png}
  \fbox{\parbox[c][.32\textheight][c]{.8\linewidth}{\centering Insert your image here}}
  \caption{Describe what the audience should notice.}
\end{figure}
\centering One sentence that connects the figure to your argument.`},
  {id:'comparison',name:'Comparison',description:'Compare two methods against the same questions.',title:'Comparing approaches',body:String.raw`\begin{columns}[T,onlytextwidth]
  \begin{column}{.48\textwidth}
    \begin{block}{Approach A}
      \begin{itemize}
        \item Assumption: state it.
        \item Strength: explain it.
        \item Limitation: name it.
      \end{itemize}
    \end{block}
  \end{column}
  \begin{column}{.48\textwidth}
    \begin{alertblock}{Approach B}
      \begin{itemize}
        \item Assumption: state it.
        \item Strength: explain it.
        \item Limitation: name it.
      \end{itemize}
    \end{alertblock}
  \end{column}
\end{columns}`},
  {id:'derivation',name:'Derivation',description:'Show a short calculation and explain the key step.',title:'From assumption to result',body:String.raw`\begin{align*}
  (a+b)^2 &= (a+b)(a+b) \\
          &= a^2+2ab+b^2.
\end{align*}
\begin{block}{Key step}
  Distribute each factor, then collect equal terms.
\end{block}`},
  {id:'section-divider',name:'Section divider',description:'Give the audience a pause and the next question.',title:'The next question',body:String.raw`\vfill
\begin{center}
  {\LARGE A new direction\par}
  \bigskip
  What do we want to understand next?
\end{center}
\vfill`},
].map(Object.freeze));

export function insertBeamerLayout(source,metadata,layoutId,{afterId}={}){
  const layout=BEAMER_LAYOUTS.find(item=>item.id===layoutId);
  if(!layout)throw Error('Choose one of the available slide layouts.');
  return insertBeamerFrame(source,metadata,{afterId,title:layout.title,body:layout.body});
}
