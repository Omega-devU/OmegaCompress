use std::io;
use tokio::process::{Child, Command};

/// Restrict the logical CPUs available to the encoder process, including
/// libraries that keep their own thread pools (such as SVT-AV1).
pub async fn spawn(cmd: &mut Command, threads: Option<usize>) -> io::Result<Child> {
    let Some(threads) = threads else {
        return cmd.spawn();
    };
    spawn_limited(cmd, threads).await
}

#[cfg(target_os = "linux")]
async fn spawn_limited(cmd: &mut Command, threads: usize) -> io::Result<Child> {
    // The callback runs after fork, before exec. Only use stack data and syscalls.
    unsafe {
        cmd.pre_exec(move || {
            let mut inherited: libc::cpu_set_t = std::mem::zeroed();
            let mut restricted: libc::cpu_set_t = std::mem::zeroed();
            let size = std::mem::size_of::<libc::cpu_set_t>();
            if libc::sched_getaffinity(0, size, &mut inherited) != 0 {
                return Err(io::Error::last_os_error());
            }
            let mut remaining = threads;
            for cpu in 0..libc::CPU_SETSIZE as usize {
                if libc::CPU_ISSET(cpu, &inherited) {
                    libc::CPU_SET(cpu, &mut restricted);
                    remaining -= 1;
                    if remaining == 0 {
                        break;
                    }
                }
            }
            if libc::sched_setaffinity(0, size, &restricted) != 0 {
                return Err(io::Error::last_os_error());
            }
            Ok(())
        });
    }
    cmd.spawn()
}

#[cfg(windows)]
async fn spawn_limited(cmd: &mut Command, threads: usize) -> io::Result<Child> {
    let mut child = cmd.spawn()?;
    if let Err(err) = set_windows_affinity(&child, threads) {
        let _ = child.kill().await;
        return Err(err);
    }
    Ok(child)
}

#[cfg(windows)]
fn set_windows_affinity(child: &Child, threads: usize) -> io::Result<()> {
    use windows_sys::Win32::System::Threading::{GetProcessAffinityMask, SetProcessAffinityMask};

    let handle = child
        .raw_handle()
        .ok_or_else(|| io::Error::other("Encoder process handle unavailable"))?;
    let mut inherited = 0usize;
    let mut system = 0usize;
    // The child owns the handle for the duration of both calls.
    unsafe {
        if GetProcessAffinityMask(handle, &mut inherited, &mut system) == 0 {
            return Err(io::Error::last_os_error());
        }
        let mut restricted = 0usize;
        for _ in 0..threads {
            if inherited == 0 {
                break;
            }
            let cpu = 1usize << inherited.trailing_zeros();
            restricted |= cpu;
            inherited &= !cpu;
        }
        if SetProcessAffinityMask(handle, restricted) == 0 {
            return Err(io::Error::last_os_error());
        }
    }
    Ok(())
}

#[cfg(not(any(target_os = "linux", windows)))]
async fn spawn_limited(_cmd: &mut Command, _threads: usize) -> io::Result<Child> {
    Err(io::Error::new(
        io::ErrorKind::Unsupported,
        "CPU affinity is not supported on this platform",
    ))
}
