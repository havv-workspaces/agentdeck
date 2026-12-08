import { cpus, freemem, totalmem } from "node:os";
import type { HardwareInfo } from "../shared/protocol";

type CpuTimes = { idle: number; total: number };

function sampleTimes(): CpuTimes {
  let idle = 0;
  let total = 0;
  for (const c of cpus()) {
    const t = c.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  return { idle, total };
}

/** CPU % from the delta between two os.cpus() samples. GPU is not measured in v0.1. */
export class HardwareSampler {
  private prev: CpuTimes | null = null;
  private last: number | null = null;

  sample(): HardwareInfo {
    const cur = sampleTimes();
    if (this.prev) {
      const dt = cur.total - this.prev.total;
      const di = cur.idle - this.prev.idle;
      if (dt > 0) this.last = Math.min(100, Math.max(0, (1 - di / dt) * 100));
    }
    this.prev = cur;
    const ramTotal = totalmem();
    const ramFree = freemem();
    // disks, topProcesses and alerts are filled in by the Controller (they need async sampling)
    return {
      ramTotal,
      ramFree,
      ramUsedPercent: ramTotal > 0 ? ((ramTotal - ramFree) / ramTotal) * 100 : 0,
      disks: [],
      disksComplete: true,
      topProcesses: null,
      alerts: [],
      cpuPercent: this.last,
      gpu: "n/a",
    };
  }
}
