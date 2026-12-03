import { routes } from './app.routes';
import { PitchMatchComponent } from './game/pitch-match.component';
import { PlayerComponent } from './player/player.component';

describe('routes', () => {
  const route = (path: string) => routes.find((candidate) => candidate.path === path);

  it('serves the player at the root, in the initial bundle', () => {
    expect(route('')?.component).toBe(PlayerComponent);
    expect(route('')?.loadComponent).toBeUndefined();
  });

  it('loads the game on demand at /play', async () => {
    const game = route('play');

    expect(game?.component).toBeUndefined();
    expect(game?.loadComponent).toEqual(jasmine.any(Function));
    expect(await game?.loadComponent?.()).toBe(PitchMatchComponent);
  });

  it('titles each section', () => {
    expect(route('')?.title).toBe('Pitch Shifter');
    expect(route('play')?.title).toContain('Pitch Match');
  });

  it('redirects any other path to the player', () => {
    expect(route('**')?.redirectTo).toBe('');
  });
});
