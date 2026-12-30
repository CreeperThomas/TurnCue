// Offline credentials and prices used by both the panel and source tests.
export const baseURL='https://packy.invalid/v1'
export const key={baseURL,token:'fake-credential',id:'aaaaaaaa-1111-2222-3333-aaaaaaaaaaaa'}
export const directory='https://www.packyapi.ai/api/pricing'
export const responses=baseURL+'/responses'
export const chat='https://aihubmix.com/v1/chat/completions'
export const hubCatalog='https://aihubmix.com/api/v1/models'
export const grokKey='fake-grok-credential'
export function hubPrices(override={}){
  return {data:[{model_id:'grok-4.6',pricing:{input:0.5,output:1.5,...override}}]}
}
export const models=['gpt-6.3-astra','grok-4.6','gpt-6.2-sol']
export function catalog(override={}){
  return {success:true,peak_active:{},group_ratio:{'azure-officially':5,codex:.5,'grok-officially':2.5,'grok-sale':.3},
    data:models.map((model_name,i)=>({model_name,quota_type:0,model_ratio:i===0?4:1,
      price_currency:'USD',completion_ratio:i===1?3:5,cache_creation_ratio_5m:i===1?1:1.25,
      tiers:[{threshold:200000,ratio:2}],supported_endpoint_types:['openai','openai-response'],
      enable_groups:i===1?['grok-officially','grok-sale']:['azure-officially','codex'],...override}))}
}
