import { createApp } from 'vue'
import { createPinia } from 'pinia'
import ActionModal from './components/ActionModal.vue'
import App from './App.vue'
import router from './router'
import './style.css'

createApp(App).component('ActionModal', ActionModal).use(createPinia()).use(router).mount('#app')
