// Deliberately restricted JSON Schema 2020-12 assertion subset.
// Unsupported keywords are rejected, not silently ignored.
type Schema=boolean|Record<string,unknown>;
const obj=(x:unknown):x is Record<string,unknown>=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const types=['null','boolean','object','array','number','integer','string'];
const keys=['type','properties','required','additionalProperties','items','minItems','maxItems','minLength','maxLength','minProperties','maxProperties','minimum','maximum','exclusiveMinimum','exclusiveMaximum','enum','const'];
const bounds=['minItems','maxItems','minLength','maxLength','minProperties','maxProperties'];
const numeric=['minimum','maximum','exclusiveMinimum','exclusiveMaximum'];
const primitive=(x:unknown)=>x===null||typeof x==='boolean'||typeof x==='number'&&Number.isFinite(x)||typeof x==='string'&&x.length<=256;
const own=(x:object,k:string)=>Object.hasOwn(x,k);
export function validSchema(value:unknown):value is Schema{
 let nodes=0;
 function visit(v:unknown,depth:number):boolean{
  if(++nodes>100||depth>8)return false;
  if(typeof v==='boolean')return true;
  if(!obj(v)||Object.keys(v).some(k=>!keys.includes(k)))return false;
  if(own(v,'type')){
   const ts=Array.isArray(v.type)?v.type:[v.type];
   if(!ts.length||ts.length>7||new Set(ts).size!==ts.length||!ts.every(t=>typeof t==='string'&&types.includes(t)))return false;
  }
  for(const k of bounds)if(own(v,k)&&!(typeof v[k]==='number'&&Number.isSafeInteger(v[k])&&Number(v[k])>=0&&Number(v[k])<=65536))return false;
  for(const k of numeric)if(own(v,k)&&!(typeof v[k]==='number'&&Number.isFinite(v[k])))return false;
  if(own(v,'required')&&(!Array.isArray(v.required)||v.required.length>32||new Set(v.required).size!==v.required.length||!v.required.every(k=>typeof k==='string'&&k.length<=128)))return false;
  if(own(v,'properties')){
   if(!obj(v.properties)||Object.keys(v.properties).length>32)return false;
   for(const [k,s] of Object.entries(v.properties))if(k.length>128||!visit(s,depth+1))return false;
  }
  for(const k of ['additionalProperties','items'])if(own(v,k)&&!visit(v[k],depth+1))return false;
  if(own(v,'const')&&!primitive(v.const))return false;
  if(own(v,'enum')&&(!Array.isArray(v.enum)||!v.enum.length||v.enum.length>32||!v.enum.every(primitive)||new Set(v.enum).size!==v.enum.length))return false;
  return true;
 }
 return visit(value,0);
}
export function matchesSchema(value:unknown,schema:Schema):boolean{
 let budget=20000;
 const matchType=(x:unknown,t:unknown)=>t==='integer'?typeof x==='number'&&Number.isInteger(x):t==='number'?typeof x==='number'&&Number.isFinite(x):t==='object'?obj(x):t==='array'?Array.isArray(x):t==='null'?x===null:typeof x===t;
 function visit(x:unknown,s:unknown):boolean{
  if(--budget<0)throw Error('schema_budget');
  if(typeof s==='boolean')return s;
  if(!obj(s))return false;
  if(own(s,'type')&&!(Array.isArray(s.type)?s.type:[s.type]).some(t=>matchType(x,t)))return false;
  if(own(s,'const')&&x!==s.const)return false;
  if(Array.isArray(s.enum)&&!s.enum.includes(x))return false;
  if(typeof x==='number'){
   if(!Number.isFinite(x))return false;
   if(typeof s.minimum==='number'&&x<s.minimum||typeof s.maximum==='number'&&x>s.maximum||typeof s.exclusiveMinimum==='number'&&x<=s.exclusiveMinimum||typeof s.exclusiveMaximum==='number'&&x>=s.exclusiveMaximum)return false;
  }
  if(typeof x==='string'){
   const n=Array.from(x).length;
   if(typeof s.minLength==='number'&&n<s.minLength||typeof s.maxLength==='number'&&n>s.maxLength)return false;
  }
  if(Array.isArray(x)){
   if(typeof s.minItems==='number'&&x.length<s.minItems||typeof s.maxItems==='number'&&x.length>s.maxItems)return false;
   if(own(s,'items'))for(const item of x)if(!visit(item,s.items))return false;
  }
  if(obj(x)){
   const ks=Object.keys(x);
   if(typeof s.minProperties==='number'&&ks.length<s.minProperties||typeof s.maxProperties==='number'&&ks.length>s.maxProperties)return false;
   if(Array.isArray(s.required)&&s.required.some(k=>typeof k!=='string'||!own(x,k)))return false;
   const props=obj(s.properties)?s.properties:{};
   for(const k of ks){
    if(own(props,k)){if(!visit(x[k],props[k]))return false}
    else if(own(s,'additionalProperties')&&!visit(x[k],s.additionalProperties))return false;
   }
  }
  return true;
 }
 try{return validSchema(schema)&&visit(value,schema)}catch{return false}
}
