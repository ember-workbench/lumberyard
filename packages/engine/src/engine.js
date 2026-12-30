import { Engine } from '@veneer-ts/engines'
import '@warp-drive/ember/install'
import * as benchdog from '@benchdog-ts/ember/services/benchdog'
import * as dovetail from '@dovetail-ts/ember/services/dovetail'
import modules from 'lumberyard:modules'
import './lumberyard.css'

export default class LumberyardEngine extends Engine {
  engineName = 'lumberyard'
  modules = {
    ...modules,
    // The services of addons: an app gets them from the addon, and an engine has its own.
    './services/benchdog': benchdog,
    './services/dovetail': dovetail,
    // The server of Lumberyard gives the flags (services/flags.ts), not the Benchdog API.
    './config/environment': { default: { benchdog: { live: false } } },
  }
  dependencies = { services: ['lumberyard-host'] }
}
