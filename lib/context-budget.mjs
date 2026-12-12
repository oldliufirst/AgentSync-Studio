const defaults={maxCharacters:60000,pageSize:20};
export function validateContextPolicy(value={}){
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!Object.hasOwn(defaults,key)))throw Error('上下文策略字段无效');
 const result={...defaults,...value};
 if(!Number.isSafeInteger(result.maxCharacters)||result.maxCharacters<16000||result.maxCharacters>262144||!Number.isSafeInteger(result.pageSize)||result.pageSize<1||result.pageSize>100)throw Error('上下文预算需为 16000–262144 字符，每页 1–100 条');
 return result;
}
const collections=['latestSummaries','planningSources','resources','acceptedHandovers','recentChanges','relatedTasks'];
const payloadSize=value=>JSON.stringify(value).length;
function measure(context){
 for(let i=0;i<4;i++){
  const json=JSON.stringify(context),characters=json.length,bytes=Buffer.byteLength(json);
  if(context.contextBudget.characters===characters&&context.contextBudget.bytes===bytes)break;
  context.contextBudget.characters=characters;context.contextBudget.bytes=bytes;
 }
 return payloadSize(context);
}
function compactItem(item,length){
 const copy=structuredClone(item);
 for(const key of ['excerpt','markdown','description','basis'])if(typeof copy[key]==='string'&&copy[key].length>length){copy[key]=copy[key].slice(0,length);copy.truncated=true;}
 if(Array.isArray(copy.files)&&copy.files.length>3){copy.files=copy.files.slice(0,3);copy.truncated=true;}
 return copy;
}

// Permissions, current rules, execution scope and nextAction are mandatory.
// Optional records have a bounded first page and can be fetched by source ID.
export function budgetTaskContext(context,policy={}){
 const {maxCharacters,pageSize}=validateContextPolicy(policy),result={...context},originals={};
 for(const name of collections){originals[name]=context[name]||[];result[name]=[];}
 result.contextBudget={maxCharacters,characters:0,bytes:0,truncated:false,omitted:Object.fromEntries(collections.map(name=>[name,originals[name].length])),retrieval:{tool:'query_task_context',pageSize}};
 if(measure(result)>maxCharacters){const error=Error('任务的规范、权限和执行要求超过上下文预算；请管理人员增大上下文预算，当前要求未被截断');error.status=409;throw error;}
 for(const name of collections){
  for(const item of originals[name].slice(0,pageSize)){
   let accepted=false;
   for(const length of [null,1000,250,0]){
    const candidate=length===null?item:compactItem(item,length);result[name].push(candidate);result.contextBudget.omitted[name]=originals[name].length-result[name].length;
    result.contextBudget.truncated=collections.some(key=>result.contextBudget.omitted[key]>0)||collections.some(key=>result[key].some(entry=>entry.truncated));
    if(measure(result)<=maxCharacters){accepted=true;break;}
    result[name].pop();
   }
   if(!accepted)break;
  }
  result.contextBudget.omitted[name]=originals[name].length-result[name].length;
 }
 result.contextBudget.truncated=collections.some(name=>result.contextBudget.omitted[name]>0)||collections.some(name=>result[name].some(item=>item.truncated));
 measure(result);return result;
}
