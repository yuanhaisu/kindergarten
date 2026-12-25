import { ref } from 'vue'
export const forest = ref(false)
export const toggle = () => { forest.value = !forest.value }
