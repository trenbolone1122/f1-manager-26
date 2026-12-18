// Reassemble the original authoring model. The three in-game meshes need no setup.
import {createHash} from 'node:crypto';
import {readFileSync, writeFileSync, existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';

const original=new URL('../assets-src/pit-service/mechanic.glb',import.meta.url);
const digest='8d12e33266356e7af96d1f21cf83d0387a4471601cbbecb775d230eab9e71457';
const verify=data=>{
  if(data.length!==49448688 || createHash('sha256').update(data).digest('hex')!==digest)
    throw new Error('The pit mechanic source is incomplete or modified. No files were overwritten.');
  return data;
};
export function readOriginal(){
  if(existsSync(original))return verify(readFileSync(original));
  const parts=Array.from({length:4},(_,i)=>readFileSync(new URL(original.href+'.part'+(i+1))));
  return verify(Buffer.concat(parts));
}
export function readModel(filename){
  if(resolve(filename)===fileURLToPath(original)&&!existsSync(original))return readOriginal();
  return readFileSync(filename);
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const bytes=readOriginal();
  if(!existsSync(original))writeFileSync(original,bytes,{flag:'wx'});
  verify(readFileSync(original));
  console.log('Verified assets-src/pit-service/mechanic.glb ('+bytes.length+' bytes).');
}
