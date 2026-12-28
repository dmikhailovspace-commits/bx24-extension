import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';

// Shift only wall-clock dates. Native timers and RAF retain their real cadence;
// the fixed offset also preserves clock continuity across page reloads.
export const installDateClock=(page,iso)=>page.addInitScript(offset=>{
 const NativeDate=Date;
 function ShiftedDate(...args){
  if(!new.target)return new NativeDate(NativeDate.now()+offset).toString();
  return Reflect.construct(NativeDate,args.length?args:[NativeDate.now()+offset],new.target);
 }
 Object.setPrototypeOf(ShiftedDate,NativeDate);ShiftedDate.prototype=NativeDate.prototype;
 ShiftedDate.now=()=>NativeDate.now()+offset;window.Date=ShiftedDate;
},Date.parse(iso)-Date.now());

const extensionRoot=resolve(import.meta.dirname,'../../extension');
// A stalled or unavailable localhost TCP socket must not leave half the
// runtime loaded. Serve the exact test bundle in-process, including fonts.
export function timeFixtureAsset(route,path,{html,source,extension=extensionRoot}){
 if(path==='/tests/native-consistency-harness.html')return route.fulfill({contentType:'text/html',body:html});
 if(path==='/extension/injected.css')return route.fulfill({contentType:'text/css',body:readFileSync(resolve(extension,'injected.css'))});
 if(/^\/extension\/fonts\/[\w-]+\.ttf$/.test(path))return route.fulfill({contentType:'font/ttf',body:readFileSync(resolve(extension,path.slice(11)))});
 if(/^\/extension\/[\w-]+\.js$/.test(path))return route.fulfill({contentType:'application/javascript',
  body:path==='/extension/injected.js' && source ? source : readFileSync(resolve(extension,path.slice(11)))});
 return null;
}
