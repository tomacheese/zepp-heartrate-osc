// Japanese text for the settings page: URL problems, send errors and side service log lines

export function urlProblem(url) {
  if (!url) return 'URL が空です'
  if (/[^\x21-\x7E]/.test(url))
    return '全角文字か空白が混ざっています。半角で入力してください'
  if (!/^https?:\/\//.test(url)) return '先頭に http:// を付けてください'
  const m = url.match(/^https?:\/\/([^/:]+)(?::(\d+))?(\/.*)?$/)
  if (!m) return 'http://192.0.2.10:8787/hr のような形で入力してください'
  if (
    /^[\d.]+$/.test(m[1]) &&
    !/^((25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(25[0-5]|2[0-4]\d|1?\d?\d)$/.test(m[1])
  ) {
    return 'IP アドレスの数字を確認してください'
  }
  if (!m[2]) return 'ポート番号がありません（通常は :8787）'
  if (Number(m[2]) < 1 || Number(m[2]) > 65_535)
    return 'ポート番号は 1〜65535 です'
  if (m[3] !== '/hr') return '末尾は /hr にしてください'
  return ''
}

export function describeError(error) {
  const waited = error.match(/\((\d+(?:\.\d+)?)s\)$/)
  if (waited && Number(waited[1]) >= 9) {
    return 'PC から返事がありません。中継ソフトの起動、ファイアウォール、同じ Wi-Fi かを確認してください'
  }
  const http = error.match(/^HTTP (\d+)$/)
  return http
    ? `PC には届きましたが、受け付けられませんでした（番号 ${http[1]}）。URL を確認してください`
    : `接続できませんでした（${error.replace(/ \([\d.]+s\)$/, '')}）`
}

const STEPS = {
  read: '心拍の読み取り後',
  calling: '送信の途中',
  called: '返事を待っている間',
  replied: '次の送信を待っている間',
  call: '送信の失敗後',
  receive: '受信の失敗後',
  tick: '処理の失敗後',
}

export function describeLine(line) {
  const m = line.match(/^((?:\d+\/\d+ )?\d\d:\d\d:\d\d) (.*)$/)
  if (!m) return line
  const [, time, text] = m
  if (text === 'side service started')
    return `${time} スマホ側の処理が始まりました`
  if (text === 'watch service destroyed')
    return `${time} 時計の常駐が終了しました（Stop を押した場合も含みます）`
  let r
  if (
    (r = text.match(
      /^watch restarted: last (\d\d:\d\d) step=(\w+) (no )?onDestroy$/
    ))
  ) {
    const how = r[3]
      ? '終了の合図なしで止まっていました'
      : '終了の合図がありました'
    return `${time} 時計の常駐が再開。前回は ${r[1]} の「${STEPS[r[2]] || '不明な段階'}」が最後で、${how}`
  }
  if ((r = text.match(/^received hr=(\d+)$/)))
    return `${time} 心拍 ${r[1]} を受信`
  if ((r = text.match(/^POST (.*)$/))) {
    return `${time} ${r[1] === 'OK' ? 'PC へ送信しました' : `PC へ送れませんでした: ${describeError(r[1])}`}`
  }
  if ((r = text.match(/^GET "[^"]*" (.*)$/))) {
    return `${time} 接続テスト${r[1] === 'OK' ? '成功' : `失敗: ${describeError(r[1])}`}`
  }
  return line
}
