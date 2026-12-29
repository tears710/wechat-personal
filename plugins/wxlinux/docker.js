'use strict';
/* docker CLI 包装（OrbStack）。只操作本插件注册的容器；长任务走异步 spawn 不阻塞 server。 */
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const IMAGE = 'docker.1ms.run/ricwang/docker-wechat:latest';

function sh(args, opts = {}) {
  const r = spawnSync('docker', args, { encoding: 'utf8', timeout: opts.timeout || 60000 });
  return { ok: r.status === 0, code: r.status, stdout: (r.stdout || '').trim(), stderr: (r.stderr || '').trim() };
}

function available() {
  const r = sh(['version', '--format', '{{.Server.Version}}'], { timeout: 8000 });
  return r.ok ? r.stdout : null;
}

function inspect(name) {
  const r = sh(['inspect', name]);
  if (!r.ok) return null;
  try { return JSON.parse(r.stdout)[0]; } catch (e) { return null; }
}

function state(name) {
  const info = inspect(name);
  if (!info) return 'missing';
  return info.State.Running ? 'running' : (info.State.Status || 'exited');
}

function create({ container, dataDir, novncPort, vncPort, image, networkHost }) {
  for (const sub of ['.xwechat', 'xwechat_files', 'downloads']) {
    fs.mkdirSync(path.join(dataDir, sub), { recursive: true });
  }
  const args = [
    'create', '--name', container, '--hostname', 'wechat',
    '--privileged', '--restart', 'unless-stopped',
    '-v', `${dataDir}/.xwechat:/root/.xwechat`,
    '-v', `${dataDir}/xwechat_files:/root/xwechat_files`,
    '-v', `${dataDir}/downloads:/root/downloads`,
    '-v', '/dev/snd:/dev/snd',
  ];
  if (networkHost) args.push('--network', 'host');
  else args.push('-p', `${novncPort}:5800`, '-p', `${vncPort}:5900`);
  args.push(
    '-e', 'LANG=zh_CN.UTF-8', '-e', 'USER_ID=0', '-e', 'GROUP_ID=0',
    '-e', 'WEB_AUDIO=1', '-e', 'TZ=Asia/Shanghai', '-e', 'KEEP_APP_RUNNING=1',
    image || IMAGE,
  );
  return sh(args, { timeout: 120000 });
}

function start(container) { return sh(['start', container], { timeout: 120000 }); }
function stop(container) { return sh(['stop', '-t', '10', container], { timeout: 60000 }); }
function rm(container) { return sh(['rm', '-f', container], { timeout: 60000 }); }

function cpTo(container, local, remote) { return sh(['cp', local, container + ':' + remote]); }

/** 容器内微信主进程 pid（/usr/bin/wechat；渲染子进程不算） */
function wxPid(container) {
  const r = sh(['exec', container, 'sh', '-c', 'pgrep -x wechat || pgrep -f "^/usr/bin/wechat"']);
  if (!r.ok || !r.stdout) return null;
  return Number(r.stdout.split('\n')[0]);
}

/** 登录探测：xwechat_files 里出现 wxid_* 且带 db_storage 才算真登录 */
function loginInfo(dataDir) {
  const root = path.join(dataDir, 'xwechat_files');
  let names = [];
  try { names = fs.readdirSync(root); } catch (e) { return { loggedIn: false, wxid: null }; }
  for (const name of names) {
    if (!name.startsWith('wxid_')) continue;
    const db = path.join(root, name, 'db_storage');
    if (fs.existsSync(db)) return { loggedIn: true, wxid: name, dbStorage: db };
  }
  return { loggedIn: false, wxid: null };
}

/** 本机所有 docker-wechat 系容器（含未注册的，供「收编」） */
function listWechat() {
  const r = sh(['ps', '-a', '--format', '{{.Names}}\t{{.Image}}\t{{.Status}}']);
  if (!r.ok) return [];
  return r.stdout.split('\n').filter(Boolean).map(line => {
    const [name, image, status] = line.split('\t');
    return { name, image, status };
  }).filter(c => /docker-wechat/i.test(c.image || ''));
}

function usedPorts() {
  const r = sh(['ps', '-a', '--format', '{{.Ports}}']);
  const out = new Set();
  for (const m of (r.stdout || '').matchAll(/:(\d+)->/g)) out.add(Number(m[1]));
  return out;
}

/** 收编已有容器：从 inspect 反推数据目录与端口 */
function adoptInfo(name) {
  const info = inspect(name);
  if (!info) return null;
  const mount = (info.Mounts || []).find(m => m.Destination === '/root/xwechat_files');
  if (!mount || !mount.Source) return null;
  const dataDir = path.dirname(mount.Source);
  const pb = (info.HostConfig && info.HostConfig.PortBindings) || {};
  const hostPort = (containerPort) => {
    const b = pb[containerPort + '/tcp'];
    return b && b[0] ? Number(b[0].HostPort) : null;
  };
  return { dataDir, novncPort: hostPort(5800), vncPort: hostPort(5900), image: info.Config.Image };
}

/** 异步 exec（长任务）；stdout/stderr 全量收集 */
function execAsync(container, cmd, opts = {}) {
  return new Promise((resolve) => {
    const child = spawn('docker', ['exec', container, 'sh', '-c', cmd], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', d => { stdout += d; });
    child.stderr.on('data', d => { stderr += d; });
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch (e) {} }, opts.timeout || 10 * 60000);
    child.on('close', code => {
      clearTimeout(timer);
      resolve({ ok: code === 0, code, stdout, stderr });
    });
  });
}

/** 新容器 provisioning：镜像精简删了 messagebus 组但留 statoverride，apt 会挂；输入/截图工具缺省没装。幂等。 */
function provision(container) {
  const have = sh(['exec', container, 'sh', '-c', 'which xdotool scrot xclip']);
  if (have.ok) return { ok: true, already: true };
  const ov = sh(['exec', container, 'dpkg-statoverride', '--list']);
  for (const line of (ov.stdout || '').split('\n').filter(Boolean)) {
    const p = line.trim().split(/\s+/).pop();
    if (p) sh(['exec', container, 'dpkg-statoverride', '--remove', p]);
  }
  const r = sh(['exec', container, 'sh', '-c', 'apt-get update -qq && apt-get install -y -qq xdotool scrot xclip'], { timeout: 300000 });
  const check = sh(['exec', container, 'sh', '-c', 'which xdotool scrot xclip']);
  return { ok: r.ok && check.ok, stderr: (r.stderr || '').slice(-200) };
}

/** 临时把 docker CLI 指向另一个 daemon（桥接 VM 里的 docker）；fn 内的 spawn 同步发生故同步恢复安全 */
function withDocker(host, fn) {
  if (!host) return fn();
  const prev = process.env.DOCKER_HOST;
  process.env.DOCKER_HOST = host;
  try { return fn(); } finally {
    if (prev === undefined) delete process.env.DOCKER_HOST; else process.env.DOCKER_HOST = prev;
  }
}

module.exports = {
  IMAGE, sh, available, inspect, state, create, start, stop, rm, cpTo, provision, withDocker,
  wxPid, loginInfo, listWechat, usedPorts, adoptInfo, execAsync,
};