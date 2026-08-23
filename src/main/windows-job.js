"use strict";

const JOB_OBJECT_LIMIT_BREAKAWAY_OK = 0x00000800;
const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000;
const JOB_OBJECT_EXTENDED_LIMIT_INFORMATION = 9;
const PROCESS_TERMINATE = 0x0001;
const PROCESS_SET_QUOTA = 0x0100;

let bindings = null;

function createLimitInfo(limitFlags) {
  return {
    BasicLimitInformation: {
      PerProcessUserTimeLimit: 0,
      PerJobUserTimeLimit: 0,
      LimitFlags: limitFlags,
      MinimumWorkingSetSize: 0,
      MaximumWorkingSetSize: 0,
      ActiveProcessLimit: 0,
      Affinity: 0,
      PriorityClass: 0,
      SchedulingClass: 0,
    },
    IoInfo: {
      ReadOperationCount: 0,
      WriteOperationCount: 0,
      OtherOperationCount: 0,
      ReadTransferCount: 0,
      WriteTransferCount: 0,
      OtherTransferCount: 0,
    },
    ProcessMemoryLimit: 0,
    JobMemoryLimit: 0,
    PeakProcessMemoryUsed: 0,
    PeakJobMemoryUsed: 0,
  };
}

function loadBindings() {
  if (process.platform !== "win32") {
    throw new Error("Windows Job Objects are only available on Windows");
  }
  if (bindings) return bindings;

  const koffi = require("koffi");
  const kernel32 = koffi.load("kernel32.dll");

  const BasicLimit = koffi.struct("PYRUS_JOBOBJECT_BASIC_LIMIT_INFORMATION", {
    PerProcessUserTimeLimit: "int64",
    PerJobUserTimeLimit: "int64",
    LimitFlags: "uint32",
    MinimumWorkingSetSize: "uintptr_t",
    MaximumWorkingSetSize: "uintptr_t",
    ActiveProcessLimit: "uint32",
    Affinity: "uintptr_t",
    PriorityClass: "uint32",
    SchedulingClass: "uint32",
  });

  const IoCounters = koffi.struct("PYRUS_IO_COUNTERS", {
    ReadOperationCount: "uint64",
    WriteOperationCount: "uint64",
    OtherOperationCount: "uint64",
    ReadTransferCount: "uint64",
    WriteTransferCount: "uint64",
    OtherTransferCount: "uint64",
  });

  const ExtendedLimit = koffi.struct("PYRUS_JOBOBJECT_EXTENDED_LIMIT_INFORMATION", {
    BasicLimitInformation: BasicLimit,
    IoInfo: IoCounters,
    ProcessMemoryLimit: "uintptr_t",
    JobMemoryLimit: "uintptr_t",
    PeakProcessMemoryUsed: "uintptr_t",
    PeakJobMemoryUsed: "uintptr_t",
  });

  bindings = Object.freeze({
    ExtendedLimit,
    createJob: kernel32.func("void *CreateJobObjectW(void *attributes, str16 name)"),
    setJob: kernel32.func("SetInformationJobObject", "int", [
      "void *",
      "int",
      koffi.pointer(ExtendedLimit),
      "uint32",
    ]),
    openProcess: kernel32.func("void *OpenProcess(uint32 access, int inherit, uint32 pid)"),
    assign: kernel32.func("int AssignProcessToJobObject(void *job, void *process)"),
    closeHandle: kernel32.func("int CloseHandle(void *handle)"),
    getLastError: kernel32.func("uint32 GetLastError()"),
    size: koffi.sizeof(ExtendedLimit),
  });
  return bindings;
}

class WindowsJob {
  constructor(handle, api) {
    this.handle = handle;
    this.api = api;
    this.closed = false;
  }

  /**
   * Close the Job Object with KILL_ON_JOB_CLOSE still active so every child
   * process in the job tree is terminated immediately.
   */
  close() {
    if (this.closed) return true;
    this.closed = true;
    const handle = this.handle;
    this.handle = null;
    return Boolean(this.api.closeHandle(handle));
  }

  /**
   * Clear KILL_ON_JOB_CLOSE before releasing the handle so detached daemons
   * (like the Pear sidecar) survive a normal exit of the CLI process.
   */
  release() {
    if (this.closed) return true;
    this.closed = true;
    const handle = this.handle;
    this.handle = null;
    try {
      this.api.setJob(
        handle,
        JOB_OBJECT_EXTENDED_LIMIT_INFORMATION,
        createLimitInfo(JOB_OBJECT_LIMIT_BREAKAWAY_OK),
        this.api.size,
      );
    } catch {
      // Best-effort clear before closing the kernel handle.
    }
    return Boolean(this.api.closeHandle(handle));
  }
}

function attachWindowsJob(pid) {
  if (process.platform !== "win32") return null;
  if (!Number.isSafeInteger(pid) || pid <= 0) {
    throw new TypeError("A valid child process id is required");
  }

  const api = loadBindings();
  const job = api.createJob(null, null);
  if (!job) {
    throw new Error(`Could not create a Windows Job Object (${api.getLastError()})`);
  }

  const closeJob = () => {
    try {
      api.closeHandle(job);
    } catch {
      // Ignore cleanup errors.
    }
  };

  const limitInfo = createLimitInfo(
    JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_BREAKAWAY_OK,
  );
  if (!api.setJob(job, JOB_OBJECT_EXTENDED_LIMIT_INFORMATION, limitInfo, api.size)) {
    const code = api.getLastError();
    closeJob();
    throw new Error(`Could not configure the Windows Job Object (${code})`);
  }

  const processHandle = api.openProcess(PROCESS_TERMINATE | PROCESS_SET_QUOTA, 0, pid);
  if (!processHandle) {
    const code = api.getLastError();
    closeJob();
    throw new Error(`Could not open the child process for containment (${code})`);
  }

  let assigned = false;
  try {
    assigned = Boolean(api.assign(job, processHandle));
  } finally {
    api.closeHandle(processHandle);
  }

  if (!assigned) {
    const code = api.getLastError();
    closeJob();
    throw new Error(`Could not assign the child process to its Windows Job Object (${code})`);
  }

  return new WindowsJob(job, api);
}

function windowsJobAvailable() {
  if (process.platform !== "win32") return true;
  try {
    loadBindings();
    return true;
  } catch {
    return false;
  }
}

module.exports = {
  JOB_OBJECT_LIMIT_BREAKAWAY_OK,
  JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
  WindowsJob,
  attachWindowsJob,
  windowsJobAvailable,
};
