// 已绑定文字由群聊 DeepSeek、私聊千问起草，Sol 备用。媒体只走 Astra。AIHubMix 的 Grok 仅接单次指定或特殊私聊。
export const DIRECT_TIMEOUT_MS=30_000
export const GROK_TIMEOUT_MS=85_000
export const dailyModel = Object.freeze({id:'gpt-6.3-astra',name:'GPT-6.3 Astra'})
export const privateModel = Object.freeze({id:'grok-4.6',name:'Grok 4.6'})
export const solModel = Object.freeze({id:'gpt-6.2-sol',name:'GPT-6.2 Sol'})
export const groupWriter=Object.freeze({id:'deepseek-flash',name:'DeepSeek Flash'})
export const privateWriter=Object.freeze({id:'qwen-plus-character',name:'Qwen Plus Character'})
