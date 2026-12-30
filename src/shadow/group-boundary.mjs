// The caller checks the addressee and owns any per-speaker state. Match whole
// short utterances only. A fragment inside a report or quote isn't a request.
const stop=[
  /^请?你?(?:能不能|能否|可以)?(?:先|赶紧|马上|给我)?(?:滚{1,5}|滚开|滚蛋|滚远一?点|闭嘴|闭上你的嘴|住嘴|离我远一?点|走开|安静一?点)$/u,
  /^请?你?(?:以后|先)?(?:别|不要|不许|不准|不用|不必)(?:再|继续)?来?(?:理我|搭理我|靠近我|烦我|打扰我|找我|联系我|回(?:复|答)?我?|跟我说话|跟我聊|说话|插嘴|插话|接话|吵我?)$/u,
  /^请?你?(?:别|不要)再?(?:吵|烦|打扰)我{1,2}正?在(?:开会|上课|工作)$/u,
  /^(?:我(?:现在)?不想再?(?:跟你|和你)?聊天?|停聊|到此为止)$/u
]

const upset=[
  /^你(?:刚才|刚刚|这话|这句)?(?:到底|又|是不是|这是|干嘛|为什么|怎么)?(?:在|搁)?(?:这儿?|那儿?)?(?:阴阳(?:怪气)?|嘲讽|讽刺|挖苦|嘲笑|骂|损|怼|调侃|内涵|笑话)(?:我|谁)$/u,
  /^请?你?(?:能不能)?(?:别|不要|不许)再?(?:这样|这么|老是)?(?:阴阳(?:怪气)?我?|嘲讽我|嘲笑我|讽刺我|挖苦我|骂我|损我|调侃我|拿我开(?:玩笑|涮)|开我的?玩笑|跟我开玩笑|开这种玩笑|跟我互损)$/u,
  /^(?:你(?:刚才|刚刚)?(?:讲的|开的|说的)|你?这(?:个|种)?)(?:玩笑|梗|笑话)(?:真的?|一点也?|一点都|并|根本|实在)?不好笑$/u,
  /^我(?:真的?|很)?(?:不喜欢|讨厌|反感|接受不了)(?:你(?:这样|这么)?(?:说我|损我|调侃我|阴阳我|开玩笑|拿我开玩笑)|这(?:种|个)(?:玩笑|梗|互损|调侃))$/u,
  /^你(?:(?:这样|这么)(?:说[我话]?|开玩笑|损我|调侃我)?|这句话|说的话)(?:让|弄得)?我(?:感到)?(?:真的?|很|有点)?(?:不舒服|不适|难受|生气|反感)$/u,
  /^你(?:烦不烦|有完没完|是不是有病)$/u,
  /^你(?:这样|这话|这次)?(?:也?太|有点|真的?)?(?:过分|过火|过界|冒犯我)$/u
]

function classify(text){
  const words=text.replace(/[,。.!?~、]/gu,'')
    .replace(/^你(?:他妈的?|他娘的?|特[么吗]|踏马的?|他喵的?|tmd?|个?傻[逼比])/iu,'你')
    .replace(/(?:[😂😅😓😑😐😒🙃😡😠😤😔🥲😭😢😳🙄😕😣😩😬🤬🙏]\uFE0F?){1,2}$/u,'')
    .replace(/(?:好不好|好吗|行不行)$/u,'')
    .replace(/[吧啊呀啦呢吗么嘛哦呗]{1,2}$/u,'')
  // “你别说” can introduce an observation. Keep 了 for this distinction.
  if(/^请?你?先?(?:别|不要)(?:(?:再|继续)说了?|说了)$/u.test(words))return 'stop'
  const line=words.replace(/了$/u,'')
  if(stop.some(pattern=>pattern.test(line)))return 'stop'
  if(upset.some(pattern=>pattern.test(line)))return 'upset'
}

export function groupBoundary(text){
  if(typeof text!=='string'||text.length>96||/[\p{Cc}\p{Zl}\p{Zp}]/u.test(text))return
  const line=text.normalize('NFKC').replace(/[\s\p{Cf}]/gu,'')
    .replace(/^小?[云雲]雀(?:酱|同学)?[呀啊]?[,。.!?~、]*/u,'')
    .replace(/^(?:我没有?在?开玩笑|我说真的|就?到这[儿里]?吧)[,。.!?~、]*/u,'')
  const whole=classify(line)
  if(whole)return whole

  // Both clauses must express a boundary. Never discard an unknown lead-in
  // (reported speech) or ending (for example, “我开玩笑的”).
  const parts=line.split(/[,。.!?~、]+/u).filter(Boolean)
  if(parts.length!==2)return
  const pair=parts.map(classify)
  if(pair.every(Boolean))return pair.includes('stop')?'stop':'upset'
}
