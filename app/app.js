App({
  // Every launch passes here, so a wake that fails later still shows in the logs
  onCreate(param = '') {
    console.log(`app create ${param}`)
  },
})
