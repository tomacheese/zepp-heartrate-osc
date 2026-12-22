// Messages for the settings page: URL problems and send errors

export function urlProblem(url) {
  if (!url) return 'The URL is empty'
  if (/[^\x21-\x7E]/.test(url)) return 'Remove spaces and full-width characters'
  if (!/^https?:\/\//.test(url)) return 'Start the URL with http://'
  const m = url.match(/^https?:\/\/([^/:]+)(?::(\d+))?(\/.*)?$/)
  if (!m) return 'Enter a URL like http://192.0.2.10:8787/hr'
  if (
    /^[\d.]+$/.test(m[1]) &&
    !/^((25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(25[0-5]|2[0-4]\d|1?\d?\d)$/.test(m[1])
  ) {
    return 'Check the numbers of the IP address'
  }
  if (!m[2]) return 'The port number is missing (usually :8787)'
  if (Number(m[2]) < 1 || Number(m[2]) > 65_535)
    return 'The port number must be 1 to 65535'
  if (m[3] !== '/hr') return 'End the URL with /hr'
  return ''
}

export function describeError(error) {
  const waited = error.match(/\((\d+(?:\.\d+)?)s\)$/)
  if (waited && Number(waited[1]) >= 9) {
    return 'No answer from the PC. Check that the relay is running, the firewall, and that both are on the same Wi-Fi'
  }
  const http = error.match(/^HTTP (\d+)$/)
  return http
    ? `The PC was reached but rejected the request (HTTP ${http[1]}). Check the URL`
    : `Could not connect (${error.replace(/ \([\d.]+s\)$/, '')})`
}
