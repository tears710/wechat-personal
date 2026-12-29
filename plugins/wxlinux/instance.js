'use strict';
/*
 * 账号控制台 = 主实例（8788）热切换活动账号，不再起子进程。
 * start=切到该账号，stop=切回 Mac 主账号；status=是否为当前活动账号。
 */
const active = require('../../core/active');

function descriptor(acct) {
  return {
    slug: acct.slug, label: acct.label,
    dataOut: acct.dataOut, workDir: acct.workDir,
    filesRoot: require('path').join(acct.dataDir, 'xwechat_files'),
    wxid: acct.wxid, container: acct.container, dockerHost: acct.dockerHost || null,
  };
}

function status(acct) {
  const cur = active.current();
  return { running: cur.slug === acct.slug, port: 8788, active: cur.slug === acct.slug };
}

function start(acct) {
  active.switchTo(descriptor(acct));
  return Object.assign(status(acct), { consoleUrl: '/' });
}

function stop() {
  active.switchTo(active.MAIN);
  return { running: false, active: 'mac' };
}

module.exports = { status, start, stop, descriptor };