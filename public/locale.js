// Resolve labels at the point of rendering. Project content is never translated.
const studioLanguage = (() => {
  const choice = localStorage.getItem('studio-language') || window.studioNativeLanguage || navigator.language;
  return /^zh/i.test(choice) ? 'zh-CN' : 'en';
})();
document.documentElement.lang = studioLanguage;
Object.assign(studioEnglish,{'我的对话':'My conversations','个人聊天与可见过程，跨 Agent、跨电脑恢复。':'Save personal conversations and visible progress; restore with your account'});
const uiText = label => studioLanguage === 'en' ? studioEnglish[label] ?? label : label;
const languageSwitch = () => '<button type="button" class="btn sm language-switch" lang="' +
  (studioLanguage === 'en' ? 'zh-CN' : 'en') + '">' + (studioLanguage === 'en' ? '简体中文' : 'English') + '</button>';
if (studioLanguage === 'en') {
  document.title = 'AgentSync Studio · ' + (location.pathname === '/admin' ? 'Admin console' : 'Workspace');
  const boot = document.querySelector('.boot');
  if (boot) boot.textContent = 'Loading AgentSync Studio…';
}
document.addEventListener('click', event => {
  if (!event.target.closest('.language-switch')) return;
  const next = studioLanguage === 'en' ? 'zh-CN' : 'en';
  localStorage.setItem('studio-language', next);
  window.chrome?.webview?.postMessage({kind:'language',language:next});
  location.reload();
});
