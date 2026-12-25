import { defineConfig } from 'vite'
import { simulationJobs } from './server/jobs'

export default defineConfig({
  plugins: [simulationJobs()],
  server: {watch: {ignored: ['**/.cache/**','**/.codex/**','**/science/.venv/**']}},
})
