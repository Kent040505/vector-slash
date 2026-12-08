// src/main.ts
import { VectorSlashGame } from './game';
import './style.css';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const game = new VectorSlashGame(canvas);
game.start();