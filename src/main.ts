import { App } from './App';

async function main(): Promise<void> {
  const canvas = document.getElementById('game') as HTMLCanvasElement;
  const app = new App(canvas);
  await app.start();
}

main().catch(console.error);
