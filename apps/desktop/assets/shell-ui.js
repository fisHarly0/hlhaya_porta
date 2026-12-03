const $ = (id) => document.getElementById(id);
window.porta
  .status()
  .then(({ health, refs }) => {
    $('status').textContent = '本机服务已连接 · ' + health.version;
    for (const ref of refs) $('ref').add(new Option(ref, ref));
    $('vault').hidden = !refs.length;
    if (!refs.length) $('notice').textContent = '尚未配置渠道。启动时可用 HLHAYA_PORTA_CONFIG 指定配置文件。';
  })
  .catch(() => {
    $('status').textContent = '本机服务连接失败。';
  });
$('vault').onsubmit = async (e) => {
  e.preventDefault();
  try {
    await window.porta.saveCredential($('ref').value, $('key').value);
    $('notice').textContent = '凭据已加密保存。';
  } catch {
    $('notice').textContent = '保存失败。请检查渠道引用与 Windows 凭据保护。';
  } finally {
    $('key').value = '';
  }
};
$('session').onsubmit = async (e) => {
  e.preventDefault();
  try {
    const s = await window.porta.createSession($('name').value);
    $('notice').textContent = '已创建会话 ' + s.title + ' · ' + s.id;
  } catch {
    $('notice').textContent = '会话创建失败。';
  }
};
