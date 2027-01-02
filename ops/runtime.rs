// Keep database credentials out of command lines and container metadata.
use std::io::{self, BufRead, BufReader, Write};
use std::net::TcpStream;
use std::os::unix::process::CommandExt;
use std::process::Command;
use std::time::Duration;

fn main() -> io::Result<()> {
    let mut args = std::env::args().skip(1);
    let program = args
        .next()
        .ok_or_else(|| io::Error::other("missing command"))?;
    let (key, role) = match program.as_str() {
        // Fixed probes used by the disposable capacity tests.
        "agent-status" => {
            print!("{}", std::fs::read_to_string("/proc/1/status")?);
            return Ok(());
        }
        "worker-peak" => {
            let status = Command::new("/usr/local/bin/arcavin-worker")
                .arg("--sync-once")
                .stdout(std::process::Stdio::null())
                .status()?;
            if !status.success() {
                return Err(io::Error::other("worker failed"));
            }
            print!("{}", std::fs::read_to_string("/sys/fs/cgroup/memory.peak")?);
            return Ok(());
        }
        "ready" => {
            let timeout = Duration::from_secs(2);
            let mut stream =
                TcpStream::connect_timeout(&"127.0.0.1:8080".parse().unwrap(), timeout)?;
            stream.set_read_timeout(Some(timeout))?;
            stream.write_all(
                b"GET /health/ready HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n",
            )?;
            let mut status = String::new();
            BufReader::new(stream).read_line(&mut status)?;
            return if status.starts_with("HTTP/1.1 200 ") {
                Ok(())
            } else {
                Err(io::Error::other("not ready"))
            };
        }
        "arcavin-admin" => ("MIGRATION_DATABASE_URL", "arcavin_migrator"),
        "arcavin-agent-gateway" => ("DATABASE_URL", "arcavin_gateway"),
        "arcavin-server" | "arcavin-worker" => {
            ("DATABASE_URL", "arcavin_app")
        }
        _ => return Err(io::Error::other("unknown command")),
    };
    let file = std::fs::read_to_string("/password")?;
    let password = file.trim_end_matches('\n');
    if password.len() != 64 || !password.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(io::Error::other("invalid password file"));
    }
    Err(Command::new(format!("/usr/local/bin/{program}"))
        .args(args)
        .env(
            key,
            format!("postgres://{role}:{password}@database:5432/arcavin"),
        )
        .exec())
}
