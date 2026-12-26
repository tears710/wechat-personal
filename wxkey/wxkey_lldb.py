"""微信密钥采集器（LLDB 侧脚本）。

在目标进程调用 CCKeyDerivationPBKDF 时读取实参，采集 (password, salt, prf, rounds)
候选并按行写入 JSONL。仅读本机、本人有权访问的进程；不联网、不外传。

由 lldb 加载：command script import wxkey_lldb.py
注册命令：wxkey_start --seconds 120 --out /path/candidates.jsonl [--launch /path/WeChat] [--pid N]

arm64 实参布局（CCKeyDerivationPBKDF 共 9 参）：
  x0=algorithm x1=password x2=passwordLen x3=salt x4=saltLen x5=prf x6=rounds
x86_64：
  rdi=algorithm rsi=password rdx=passwordLen rcx=salt r8=saltLen r9=prf [rsp+8]=rounds
"""
import json
import os
import time

import lldb

TARGET_SYMBOL = "CCKeyDerivationPBKDF"
PW_MIN, PW_MAX = 8, 512
SALT_MIN, SALT_MAX = 1, 128

_out_path = None
_seen = set()
_hits = 0
_started = 0


def _read_mem(process, addr, length):
    if not addr or length <= 0:
        return None
    err = lldb.SBError()
    data = process.ReadMemory(addr, length, err)
    if not err.Success() or data is None:
        return None
    return bytes(data)


def _reg(frame, name):
    v = frame.FindRegister(name)
    if v is None or not v.IsValid():
        return 0
    return v.GetValueAsUnsigned()


def _args(frame):
    """返回 (alg, pw_ptr, pw_len, salt_ptr, salt_len, prf, rounds)"""
    triple_name = frame.GetThread().GetProcess().GetTarget().GetTriple()
    if "x86_64" in triple_name or "i386" in triple_name:
        alg = _reg(frame, "rdi")
        pw = _reg(frame, "rsi")
        pw_len = _reg(frame, "rdx")
        salt = _reg(frame, "rcx")
        salt_len = _reg(frame, "r8")
        prf = _reg(frame, "r9")
        # 第 7 个参数在栈上：入口处 rsp 指向返回地址
        sp = _reg(frame, "rsp")
        rounds = 0
        process = frame.GetThread().GetProcess()
        raw = _read_mem(process, sp + 8, 8)
        if raw:
            rounds = int.from_bytes(raw[:8], "little")
        return alg, pw, pw_len, salt, salt_len, prf, rounds
    alg = _reg(frame, "x0")
    pw = _reg(frame, "x1")
    pw_len = _reg(frame, "x2")
    salt = _reg(frame, "x3")
    salt_len = _reg(frame, "x4")
    prf = _reg(frame, "x5")
    rounds = _reg(frame, "x6")
    return alg, pw, pw_len, salt, salt_len, prf, rounds


def on_hit(frame, bp_loc, internal_dict):
    global _hits
    try:
        process = frame.GetThread().GetProcess()
        alg, pw_ptr, pw_len, salt_ptr, salt_len, prf, rounds = _args(frame)
        if not (PW_MIN <= pw_len <= PW_MAX) or not (SALT_MIN <= salt_len <= SALT_MAX):
            return False
        pw = _read_mem(process, pw_ptr, pw_len)
        salt = _read_mem(process, salt_ptr, salt_len)
        if not pw or not salt:
            return False
        key = (pw.hex(), salt.hex(), prf, rounds)
        if key in _seen:
            return False
        _seen.add(key)
        _hits += 1
        rec = {
            "t": round(time.time(), 3),
            "elapsed": round(time.time() - _started, 1),
            "alg": alg,
            "prf": prf,
            "rounds": rounds,
            "pw_len": pw_len,
            "pw_hex": pw.hex(),
            "salt_len": salt_len,
            "salt_hex": salt.hex(),
        }
        if _out_path:
            with open(_out_path, "a", encoding="utf-8") as f:
                f.write(json.dumps(rec) + "\n")
                f.flush()
                os.fsync(f.fileno())
        return False
    except Exception:
        return False


def start(debugger, command, result, internal_dict):
    global _out_path, _started, _hits
    debugger.SetAsync(False)
    argv = command.split()
    opts = {"seconds": 60, "out": "/tmp/wxkey_candidates.jsonl", "launch": None, "pid": 0, "args": "[]"}
    i = 0
    while i < len(argv):
        a = argv[i]
        if a == "--seconds":
            i += 1
            opts["seconds"] = int(argv[i])
        elif a == "--out":
            i += 1
            opts["out"] = argv[i]
        elif a == "--launch":
            i += 1
            opts["launch"] = argv[i]
        elif a == "--pid":
            i += 1
            opts["pid"] = int(argv[i])
        elif a == "--args":
            i += 1
            opts["args"] = argv[i]
        i += 1

    _out_path = opts["out"]
    _started = time.time()
    open(_out_path, "w").close()
    os.chmod(_out_path, 0o600)

    target = debugger.GetSelectedTarget()
    if not target or not target.IsValid():
        result.SetError("没有 target")
        return

    bp = target.BreakpointCreateByName(TARGET_SYMBOL)
    if bp.GetNumLocations() == 0:
        bp = target.BreakpointCreateByName(TARGET_SYMBOL, None)
    bp.SetScriptCallbackFunction("wxkey_lldb.on_hit")
    bp.SetAutoContinue(True)

    if opts["launch"]:
        launch_info = lldb.SBLaunchInfo(json.loads(opts["args"]))
        launch_info.SetLaunchFlags(lldb.eLaunchFlagNone)
        err = lldb.SBError()
        process = target.Launch(launch_info, err)
    else:
        err = lldb.SBError()
        process = target.AttachToProcessWithID(err, opts["pid"])
    if not err.Success():
        result.SetError("附加/启动失败: " + err.GetCString())
        return

    deadline = time.time() + opts["seconds"]
    while time.time() < deadline:
        state = process.GetState()
        if state == lldb.eStateExited or state == lldb.eStateDetached:
            break
        if state == lldb.eStateStopped:
            process.Continue()
        elif state in (lldb.eStateRunning, lldb.eStateAttaching, lldb.eStateLaunching):
            time.sleep(0.2)
        else:
            break

    try:
        if process.GetState() in (lldb.eStateStopped, lldb.eStateRunning):
            process.Detach()
    except Exception:
        pass
    result.PutCString("wxkey_start done hits=%d out=%s" % (_hits, _out_path))


def __lldb_init_module(debugger, internal_dict):
    debugger.HandleCommand("command script add -f wxkey_lldb.start wxkey_start")
