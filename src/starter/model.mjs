export function writer({name,prompt,endpoint,key,model,limit}, request=fetch) {
  const calls = []
  const system = '你是 AI 助手，名字是「'+name+'」。'+prompt+
    '\n按最后一次改口回答，独立问题都保留。只写一条简短的纯文本回复。不要冒充真人或声称执行了操作。'
  return async (text, history=[], signal) => {
    signal?.throwIfAborted()
    if (!endpoint) return '[offline] '+text.slice(0,200)
    const now = Date.now()
    while (calls.length && calls[0] <= now-3600000) calls.shift()
    if (calls.length >= limit) throw Error('hourly limit')
    calls.push(now)
    const headers = {'Content-Type':'application/json'}
    if (key) headers.Authorization = 'Bearer '+key
    const deadline = AbortSignal.timeout(30000)
    const response = await request(endpoint, {
      method:'POST', redirect:'error', headers,
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
      body:JSON.stringify({
        model, stream:false, max_tokens:300,
        messages:[{role:'system',content:system}, ...history, {role:'user',content:text}]
      })
    })
    if (!response.ok) throw Error('model HTTP '+response.status)
    const {choices} = await response.json()
    const first = choices?.[0]
    const message = first?.message
    const answer = message?.content
    if (first?.finish_reason !== 'stop' || message?.role !== 'assistant' ||
        message.tool_calls || message.function_call || message.refusal ||
        typeof answer !== 'string' || !answer.trim() || answer.length > 1500 ||
        /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]|\[CQ:|^\s*\[[GP]:/imu.test(answer))
      throw Error('invalid model response')
    return answer.trim().replace(/\s*\n+\s*/gu,' ')
  }
}
