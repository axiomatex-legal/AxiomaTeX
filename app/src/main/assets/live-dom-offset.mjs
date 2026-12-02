/** Length of the source represented by the DOM before a native Range endpoint.
 * This mirrors LiveEditor.serialize on a Range's prefix fragment, including
 * native DIV/P separators, atomic source and protected setup. It only reads
 * existing nodes: asking for the caret must not clone every preceding formula.
 */
export function serializedLivePrefixLength(root,container,offset,{includeHidden=true,atomSource}={}) {
  const ancestors=new Set();
  for(let node=container;node&&node!==root;node=node.parentNode)ancestors.add(node);
  function read(parent) {
    let length=0,newline=false;
    const append=(size,endsWithNewline)=>{if(size){length+=size;newline=endsWithNewline;}};
    const limit=parent===container?offset:parent.childNodes.length;
    for(let index=0;index<limit;index++) {
      const node=parent.childNodes[index],partial=ancestors.has(node);
      if(node.nodeType===3) {
        const size=node===container?offset:node.data.length;
        append(size,node.data[size-1]==='\n');
      } else if(node.nodeType===1&&!(node.hasAttribute('data-source-hidden')&&!includeHidden)) {
        const source=atomSource(node);
        if(source!==null)append(source.length,source.endsWith('\n'));
        else if(node.tagName==='BR')append(1,true);
        else {
          if((node.tagName==='DIV'||node.tagName==='P')&&length&&!newline)append(1,true);
          const child=read(node);append(child.length,child.newline);
        }
      }
      if(partial)break;
    }
    return {length,newline};
  }
  return read(root).length;
}
