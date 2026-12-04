import './src/polyfills/webCrypto'; // must run first: plain-http LAN web build lacks crypto.randomUUID / crypto.subtle
import {registerRootComponent} from 'expo';
import App from './src/App';
import './src/services/backupWake'; // defines the push wake-up task at bundle load (Android starts the bundle headless to deliver a push)

registerRootComponent(App);
