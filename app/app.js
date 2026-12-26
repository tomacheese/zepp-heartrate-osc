import { lifecycle } from './shared/events'

App({
  onCreate() {
    lifecycle('app ev=create')
  },
  onDestroy() {
    lifecycle('app ev=destroy')
  },
})
