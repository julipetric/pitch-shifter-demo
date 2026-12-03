import { ComponentFixture, TestBed } from '@angular/core/testing';
import { SPECTRAL_STOPS } from '../../visual/spectral-palette';
import { DifficultyId } from '../difficulty';
import { DifficultyBadgeComponent } from './difficulty-badge.component';

describe('DifficultyBadgeComponent', () => {
  let fixture: ComponentFixture<DifficultyBadgeComponent>;

  function render(difficulty: DifficultyId, compact = false): HTMLElement {
    fixture = TestBed.createComponent(DifficultyBadgeComponent);
    fixture.componentRef.setInput('difficulty', difficulty);
    fixture.componentRef.setInput('compact', compact);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  const lit = (host: HTMLElement) => host.querySelectorAll('.level.is-lit').length;

  it('names the difficulty and lights one more bar for each step up', () => {
    expect(render('easy').textContent).toContain('Easy');
    expect(lit(render('easy'))).toBe(1);
    expect(lit(render('medium'))).toBe(2);
    expect(render('hard').textContent).toContain('Hard');
    expect(lit(render('hard'))).toBe(3);
  });

  it('colours the bars along the spectral scale, warmer for harder', () => {
    expect(render('easy').style.getPropertyValue('--level')).toBe(SPECTRAL_STOPS[1]);
    expect(render('medium').style.getPropertyValue('--level')).toBe(SPECTRAL_STOPS[2]);
    expect(render('hard').style.getPropertyValue('--level')).toBe(SPECTRAL_STOPS[3]);
  });

  it('drops the name when compact, leaving the bars', () => {
    const host = render('medium', true);

    expect(host.querySelector('.name')).toBeNull();
    expect(host.querySelectorAll('.level').length).toBe(3);
  });
});
