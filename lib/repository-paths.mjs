// Hook and server-side guard paths must not load local workspace or P4 client state.
export function repositoryFilePath(value){if(typeof value!=='string'||!value||value.length>240||value.startsWith('/')||/[\\:\x00-\x1f*?]/.test(value)||value.split('/').some(part=>!part||part==='.'||part==='..'))throw Error('仓库事件需使用明确的相对文件路径');return value;}
