import english from './english.json' with {type:'json'};

// Language preferences are request-local. Never translate arbitrary response objects.
export function language(preference) {
  const fallback = process.env.AGENTSYNC_LANG || Intl.DateTimeFormat().resolvedOptions().locale;
  const supported = String(preference || '').split(',').map(item => item.trim().split(';')[0])
    .find(item => /^(zh|en)(-|$)/i.test(item));
  return /^zh/i.test(supported || fallback) ? 'zh-CN' : 'en';
}
export function systemText(text, locale) {
  if (locale !== 'en' || typeof text !== 'string') return text;
  if (Object.hasOwn(english, text)) return english[text];
  return text.replace(/[\u3400-\u9fff，。；：、！？（）【】“”「」…]+/g,
    key => Object.hasOwn(english, key) ? english[key] : key);
}
export const terminalText = (zh, en) => language() === 'en' ? en : zh;
