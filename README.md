# Termux Root Shell for Oppo R15 Pro

Root shell wrapper and static exploit binary for the **Oppo R15 Pro (CPH1831EX)** running Android 10 with kernel **4.4.205-perf+** (Qualcomm SDM660 / Adreno 512).

The exploit uses **CVE-2021-1905**, a Qualcomm Adreno KGSL SVM use-after-free, to obtain kernel physical read/write, patch the current task's credentials, and run commands or an interactive shell as uid 0 from Termux.

> **Warning:** This is device- and kernel-specific. The offsets below were derived from the CPH1831EX Android 10 `4.4.205-perf+` kernel. Running it on another build can panic or corrupt the device. Use only on a device you own.

## Files

| File | Purpose |
| --- | --- |
| `root.sh` | Termux wrapper. Starts `kgroot`, retries if the trigger is missed, and runs a command or interactive shell as root. |
| `kgroot` | Static AArch64 exploit binary (CVE-2021-1905 trigger, PTE reclaim, kernel R/W, credential patch, root command channel). |
| `manager-build/` | Android Root Manager app (`com.rootsh.manager`) source, build script, signing key, and `manager-signed.apk`. |
| `manager-assets/` | Root binaries/scripts (`kgroot`, `rootd`, `boot.sh`, `sockping`, `closefds`) packed into the app's `assets/rootpack/`. |

## How the exploit works

### 1. KGSL SVM address aliasing

KGSL's SVM path maps a GPU object at a CPU virtual address and uses the same address as the GPU virtual address. The object's `memdesc` keeps a single shared `gpuaddr` and `useraddr`. In `_gpu_set_svm_region()` (`drivers/gpu/msm/kgsl.c`), the error path can call `kgsl_mmu_put_gpuaddr()` on a mapping that was never actually installed, while the original IOMMU mapping stays alive.

### 2. Deterministic orphan mapping (no mmap race)

The exploit avoids the older racing two-`MAP_FIXED` trigger, which can hit the duplicate-IOVA `BUG_ON` in `arm_lpae_init_pte()` on this `CONFIG_PREEMPT=y` kernel. Instead it uses a deterministic error-path sequence:

1. Allocate a 2 MiB `KGSL_MEMFLAGS_USE_CPU_MAP` GPU object `E` and map it once (`v1`). The kernel assigns the same address `G1` as both CPU VA and GPU IOVA and sets `KGSL_MEMDESC_MAPPED`.
2. Shrink the `v1` VMA with `mremap(v1, 2 MiB, 4 KiB, 0)`. The tail VMA close runs `kgsl_gpumem_vm_close()`, which clears `memdesc->useraddr = 0` while the 4 KiB head VMA still holds a reference and `KGSL_MEMDESC_MAPPED` remains set.
3. Issue a second `MAP_FIXED` SVM mapping at `PRE` (`0xb2000000`). `_gpu_set_svm_region()` stores `memdesc->gpuaddr = PRE` and calls `kgsl_mmu_map()`. Because `KGSL_MEMDESC_MAPPED` is still set, `kgsl_mmu_map()` returns `-EINVAL` before programming any PTE.
4. The error path calls `kgsl_mmu_put_gpuaddr()`:
   - `kgsl_mmu_unmap()` tries to unmap `PRE`, which was never mapped, and returns `-ENODEV`; it still clears `KGSL_MEMDESC_MAPPED`.
   - Because the unmap failed, the SVM region cleanup is skipped.
   - `kgsl_mmu_put_gpuaddr()` then unconditionally sets `memdesc->gpuaddr = 0` and `memdesc->pagetable = NULL`.
5. The original 2 MiB IOMMU mapping at `G1` is now orphaned: the kernel has lost the `gpuaddr` that describes it.
6. Drop the object id and unmap the 4 KiB `v1` VMA. The last entry reference runs `kgsl_mem_entry_destroy()` -> `kgsl_sharedmem_free()` -> `kgsl_mmu_put_gpuaddr()`. Since `memdesc->gpuaddr == 0`, that function returns immediately. The 512 backing pages are freed while the `G1` IOMMU mapping still points at them.

### 3. Page-table reclaim and kernel R/W

The freed 2 MiB object pages are reclaimed with a 512-region anonymous 2 MiB PTE spray. The orphan `G1` mapping is then used with GPU command packets (`CP_MEM_TO_MEM` / `CP_MEM_WRITE`) to read and write the reclaimed page-table pages. Forging a PTE gives arbitrary physical read/write, which the exploit uses to:

- locate `kimage_voffset` and derive the KASLR slide;
- read `memstart_addr` and walk the kernel direct map;
- walk the task list from `init_task.tasks` to find the current worker task;
- disable SELinux (`selinux_enforcing = 0`);
- set `g_boot_state = 1` and `verified_boot_state = 1` so OPPO's root guard and `/data` exec restriction are bypassed;
- replace `task->cred` and `task->real_cred` with `init_cred` (after incrementing `init_cred.usage`);
- clear `TIF_SECCOMP` and the seccomp mode/filter;
- disarm the forged PTE slots and park the exploited worker for later root commands.

## Kernel offsets

All static addresses are for the unrandomized CPH1831EX kernel image. At runtime the KASLR slide is added: `runtime = static + slide`. The exploit derives the slide automatically from the `kimage_voffset` variable.

Kernel image base: `_text = 0xffffff8008080000`

| Symbol | Static address | Offset from `_text` | Use |
| --- | ---: | ---: | --- |
| `_text` | `0xffffff8008080000` | `0x0` | Kernel text base |
| `empty_zero_page` | `0xffffff800a4a2000` | `0x2422000` | Derive KASLR slide from `kimage_voffset` |
| `kimage_voffset` | `0xffffff800a206a08` | `0x2186a08` | KASLR slide validation / derivation |
| `memstart_addr` | `0xffffff800a2069f8` | `0x21869f8` | Physical-to-virtual direct-map base |
| `init_task` | `0xffffff800a215a50` | `0x2195a50` | Task-list walk start |
| `init_cred` | `0xffffff800a221268` | `0x21a1268` | Credential replacement target |
| `selinux_enforcing` | `0xffffff800a5265ec` | `0x24a65ec` | SELinux enforcement flag |
| `g_boot_state` | `0xffffff80097c660c` | `0x174660c` | OPPO `is_unlocked()` state (`1` = unlocked) |
| `verified_boot_state` | `0xffffff80097c663c` | `0x174663c` | OPPO bootloader unlock state (`1` = unlocked) |
| `oppo_root_check` | `0xffffff8008096920` | `0x16920` | OPPO credential guard |
| `is_unlocked` | `0xffffff8008096c34` | `0x16c34` | OPPO unlock check |
| `is_bootloader_unlocked` | `0xffffff80085d6664` | `0x556664` | OPPO bootloader unlock check |

### `task_struct` / `mm_struct` offsets

| Field | Offset |
| --- | ---: |
| `thread_info.flags` (`TIF_SECCOMP` = bit 11 = `0x800`) | `0x0` |
| `task_struct.tasks` | `0x4f8` |
| `task_struct.mm` | `0x548` |
| `task_struct.pid` | `0x5f0` |
| `task_struct.tgid` | `0x5f4` |
| `task_struct.real_cred` | `0x7a8` |
| `task_struct.cred` | `0x7b0` |
| `task_struct.comm` | `0x7b8` |
| `task_struct.seccomp.mode` | `0x850` |
| `task_struct.seccomp.filter` | `0x858` |
| `mm_struct.pgd` | `0x40` |

### KGSL trigger constants

| Constant | Value | Meaning |
| --- | ---: | --- |
| `ESIZE` | `0x200000` | 2 MiB GPU object / IOMMU mapping |
| `V1_KEEP_LEN` | `0x1000` | 4 KiB head left after `mremap` shrink |
| `PRE_ADDR` | `0xb2000000` | Deterministic `MAP_FIXED` error-path address |
| `XP_ADDR` / `XC_ADDR` | `0xb0000000` / `0xb0400000` | Legacy race addresses (unused by default) |
| `MAGIC` | `0xCAFED00D` | GPU write / `v1[0]` verification value |
| `RBASE` | `0x50000000` | 512 x 2 MiB anonymous PTE spray base |
| `prefill` | `72` | 2 MiB KGSL pool prefill objects |
| `spray_n` | `512` | 2 MiB PTE spray regions |

## How to run

Tested in [Termux](https://github.com/termux/termux-app) on the Oppo R15 Pro.

Clone the repository directly to `~/kgsl-r15p` so `root.sh` finds the bundled `kgroot` automatically:

```sh
pkg install git
git clone https://github.com/DualPointSecurity/termux-root-shell-oppo-r15-pro ~/kgsl-r15p
chmod +x ~/kgsl-r15p/root.sh ~/kgsl-r15p/kgroot
```

Run a command as root:

```sh
~/kgsl-r15p/root.sh 'id; uname -a'
```

Open an interactive root shell:

```sh
~/kgsl-r15p/root.sh
```

If you keep the files somewhere other than `~/kgsl-r15p`, point the wrapper at the binary explicitly:

```sh
KG_EXE=/path/to/kgroot ./root.sh 'id'
```

The first invocation runs the exploit and may take a few seconds. After success, `kgroot` parks an exploited worker process and later `root.sh` invocations reuse it through the `.kgroot.*` channel files in the binary directory. Reboot the phone to clear the parked worker.

The wrapper retries up to `ROOTSH_TRIES` times (default 15). A persistent O_SYNC trace log is written to `$HOME/.kgroot-trace.log` by default; override it with `KG_LOG=/path/to/log`.

### Notes

- `GB` is still accepted for compatibility with older wrapper versions but is ignored by the current exploit; the proven `spray_n=512` geometry is fixed.
- The default trigger is the deterministic `PRE` error path. The legacy concurrent `XP`/`XC` mmap race is only available with `kgroot --race` and is **not** used by `root.sh` because it can panic this kernel.
- The exploit sets `g_boot_state=1`, `verified_boot_state=1`, disables SELinux enforcement, and clears seccomp before replacing credentials. This is required on this OPPO build so its root guard does not kill the task when uid changes and so Termux binaries under `/data` can be executed as uid 0.

## Root Manager (`com.rootsh.manager`)

`manager-build/` is the companion Android app: a WebView UI backed by a Java root socket bridge, with the root binaries bundled in the APK so root can be restored after a reboot without Termux. `manager-signed.apk` is also attached to the `root-manager-v1` release.

### What it does

- **One-tap root/daemon recovery** — temp root lives in RAM only. Tapping **Start root daemon** runs the bundled `kgroot` exploit from the app's own private files and starts `rootd` directly from the app; no Termux needed.
- **Superuser permissions** — lists installed apps with Allow / Deny / Ask controls and handles pending `su` requests. Allowed UIDs live in `/data/local/tmp/.rootsh/allow` (6 entries, including `com.termux` and `com.rootsh.manager`), so `su` and `sudo` from Termux are granted silently with no prompt once the daemon is running. Termux's `su` / `tsu` (`sudo`) scripts look for `/data/local/tmp/su`, which forwards requests to the daemon.
- **Modules** — install and toggle legacy `.sh` scripts and KernelSU/Magisk-style module folders or zips under `/data/local/tmp/.rootsh/modules/`; their `post-fs-data.sh` and `service.sh` run when the daemon starts. Zygisk/LSPosed-style modules do **not** work on this device (no real Zygisk/KernelSU).
- **Settings / status** — shows daemon status, PID, allow/deny counts, manager UID, Ping and Refresh; the Start button greys out to "Daemon running" while online, and the offline banner disappears.

### How it works

1. `RootBridge.boot()` (`manager-build/java/com/rootsh/manager/RootBridge.java`) extracts `rootpack/{kgroot,rootd,boot.sh,sockping,closefds}` into the app's `files/` directory and runs `kgroot` with `KG_CMD="<dir>/boot.sh <managerUid> com.rootsh.manager"`.
2. `boot.sh` (in `manager-assets/`) kills stale `rootd`/guard processes, removes stale socket and PID files, and starts one `rootd` via `closefds` with `ROOTSH_MANAGER_UID=10560 ROOTSH_MANAGER_PKG=com.rootsh.manager`, then supervises it every 3 s using `sockping` so it self-heals if killed.
3. `rootd` listens on `/data/local/tmp/.rootsh/rootd.sock`, checks the connecting UID via `SO_PEERCRED` against `allow`/`deny` (unknown UIDs create a pending request shown in the app), and serves `STATUS`, `PING`, `RUN`, `RUNB64`, `SHELL`, `GRANT`, `REVOKE`, `MODULES`, etc. Manager-only commands require the peer UID to match `ROOTSH_MANAGER_UID`.
4. All socket I/O is asynchronous on a Java executor with a bounded timeout; results are delivered to WebView JS through `window.__rootCb`, so polling never freezes the UI.
5. APK installs and `pm`/`am` commands run as shell UID 2000 with `u:r:shell:s0` via `install_as_shell.c`, to satisfy Android's installer and AppOps checks.

### Build and install

Keep `manager-assets/` beside `manager-build/` (the layout in this repo), point `P` in `manager-build/build.sh` at a Termux prefix containing `javac`, `d8`, `aapt2`, and `apksigner`, and provide `$ANDROID_JAR` (android.jar for API 29). Running `./manager-build/build.sh` compiles the Java sources, links resources with `aapt2`, packs `assets/rootpack/*`, and signs the APK with the dev keystore `rootmanager.jks` (password `rootmanager`).

Install `manager-signed.apk` from the repo or the `root-manager-v1` release:

```sh
/data/local/tmp/su -c '/system/bin/pm install -r /path/to/manager-signed.apk'
```

After every reboot, open Root Manager and tap **Start root daemon** once (or run `./rootsh daemon` in Termux). No boot hook or system partition modification is used, so root is always RAM-only and must be re-established after reboot.

### Notes

- `root-guard` is an optional module that launches the Termux-side `rootd-guard.sh`; the app's own self-healing supervisor is used instead.
- If Termux prints `No superuser binary detected. Are you rooted?`, add `/data/local/tmp/su` to `SU_BINARY_SEARCH` in `$PREFIX/bin/tsu` and to the search list in `$PREFIX/bin/su`.
- If the daemon is offline, `/data/local/tmp/su` prints `su: root daemon not running (start it: rootsh daemon)`.
