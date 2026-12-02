import test from 'node:test';
import assert from 'node:assert/strict';
import {findAttachmentFigures,resizedFigureCommand} from '../app/src/main/assets/image-workflow.mjs';

const raw=String.raw,example=raw`\includegraphics[width=.8\linewidth]{attachments/example.png}`;
const actual=raw`\includegraphics*[angle=15,width=.9\linewidth]{attachments/actual.png}`;

test('Figure size excludes inline code bodies and their options while preserving exact actual command offsets',()=>{
  const examples=[
    raw`\verb|${example}|`,raw`\verb*+${example}+`,raw`\Verb|${example}|`,
    raw`\Verb*[formatcom={\color{red}},commandchars=\\\{\}]|${example}|`,
    raw`\lstinline|${example}|`,raw`\lstinline*[language={[LaTeX]TeX}]!${example}!`,
    raw`\lstinline{${example}}`,raw`\mintinline{latex}|${example}|`,
    raw`\mintinline[breaklines,formatcom={${example}}]{latex}{${example}}`,
    raw`\mintinline [escapeinside=||] {latex} +${example}+`
  ];
  for(const shown of examples) {
    const source='😀 example: '+shown+'\n'+actual+'\n'+shown;
    const figures=findAttachmentFigures(source);
    assert.equal(figures.length,1,shown);
    assert.equal(figures[0].start,source.indexOf(actual));
    assert.equal(figures[0].end,source.indexOf(actual)+actual.length);
    const resized=resizedFigureCommand(figures[0],40);
    assert.equal(resized,raw`\includegraphics*[angle=15,width=0.4\linewidth,height=0.65\textheight,keepaspectratio]{attachments/actual.png}`);
    const next=source.slice(0,figures[0].start)+resized+source.slice(figures[0].end);
    assert.equal(next,'😀 example: '+shown+'\n'+resized+'\n'+shown);
  }
});

test('unfinished delimiter literals stop at their line boundary and command prefixes are not mistaken for literal readers',()=>{
  for(const prefix of [raw`\verb|`,raw`\Verb|`,raw`\lstinline[language=TeX]|`,raw`\mintinline{latex}|`]) {
    const source=prefix+example+'\r\n'+actual;
    assert.deepEqual(findAttachmentFigures(source).map(figure=>figure.source),[actual]);
  }
  for(const command of [raw`\Verbatimish`,raw`\lstinlineCustom`,raw`\mintinlineExtra`]) {
    assert.deepEqual(findAttachmentFigures(command+' '+actual).map(figure=>figure.source),[actual]);
  }
});

test('Figure size keeps existing comment, environment, macro and escaped-command exclusions',()=>{
  const source=[
    '% '+example,
    raw`\begin{lstlisting}`+'\n'+example+'\n'+raw`\end{lstlisting}`,
    raw`\newcommand{\myfigure}{${example}}`,
    raw`\\includegraphics{attachments/escaped.png}`,
    actual,actual
  ].join('\n');
  const figures=findAttachmentFigures(source);
  assert.deepEqual(figures.map(figure=>figure.source),[actual,actual]);
  assert.notEqual(figures[0].start,figures[1].start);
});
