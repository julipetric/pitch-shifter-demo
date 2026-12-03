import { Routes } from '@angular/router';
import { PlayerComponent } from './player/player.component';

/**
 * The player is the home route and part of the initial bundle. The game loads on demand, in
 * its own chunk, the first time its route is visited.
 */
export const routes: Routes = [
  { path: '', component: PlayerComponent, title: 'Pitch Shifter' },
  {
    path: 'play',
    loadComponent: () => import('./game/pitch-match.component').then((m) => m.PitchMatchComponent),
    title: 'Pitch Match · Pitch Shifter',
  },
  { path: '**', redirectTo: '' },
];
