// Seatbelt requires access to the root directory itself during startup.
// Every path is literal, including "/" — no directory tree is readable.
export const profile = `
(version 1)
(deny default (with no-log))
(allow process-exec (literal (param "NODE")))
(allow file-map-executable (literal (param "NODE")))
(allow file-read* (literal "/") (literal "/dev/null")
  (literal (param "NODE")) (literal (param "TEMPLATE")))
(allow sysctl-read (sysctl-name "hw.pagesize_compat"))
(allow sysctl-read (sysctl-name "kern.ostype") (sysctl-name "kern.osrelease")
  (sysctl-name "kern.version") (sysctl-name "hw.machine") (sysctl-name "kern.hostname"))
`
