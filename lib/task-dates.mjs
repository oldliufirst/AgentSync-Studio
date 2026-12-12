import {fail} from './domain.mjs';

export function taskDates(input={},previous={}){
 const result={};for(const key of ['startDate','endDate']){const value=input[key]===undefined?previous[key]||'':input[key];if(typeof value!=='string'||value!==''&&(!/^\d{4}-\d{2}-\d{2}$/.test(value)||value.startsWith('0000')||!Number.isFinite(Date.parse(value+'T00:00:00Z'))||new Date(value+'T00:00:00Z').toISOString().slice(0,10)!==value))fail((key==='startDate'?'开始':'结束')+'日期无效，请使用 YYYY-MM-DD');result[key]=value;}
 if(result.startDate&&result.endDate&&result.endDate<result.startDate)fail('结束日期不能早于开始日期');return result;
}
