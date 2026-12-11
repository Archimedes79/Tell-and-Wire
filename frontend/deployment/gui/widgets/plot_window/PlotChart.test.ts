import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import PlotChart, { asDrawing, drawingSource, toFigure, valueLabel } from './PlotChart';

describe('a figure: what a node sends a chart', () => {
  /**
   * Choosing bars or a donut is a *value*, so it can come down a wire from a
   * dropdown on the GUI -- which a node writing finished SVG could never follow.
   */
  it('is the kind and the title of an object, a bare list of numbers, or JSON text, with the kind chosen when nobody asked', () => {
    const point = { label: 'a', value: 1 };
    expect(toFigure({ kind: 'donut', title: 'Population', points: [point] })).toEqual({ kind: 'donut', title: 'Population', points: [point] });
    expect(toFigure([1, 2, 3])).toMatchObject({ kind: 'columns', points: [{ label: '0', value: 1 }, { label: '1', value: 2 }, { label: '2', value: 3 }] });
    expect(toFigure(Array.from({ length: 30 }, (_, i) => i))?.kind).toBe('line');
    for (const kind of ['pie', 'doughnut', 'Donut']) expect(toFigure({ kind, points: [point] })?.kind).toBe('donut');
    expect(toFigure({ kind: 'bar', points: [point] })?.kind).toBe('bars');
    expect(toFigure({ kind: 'sunburst', points: [point] })?.kind).toBe('columns');
    expect(toFigure('{"kind":"bars","points":[{"label":"a","value":2}]}')?.kind).toBe('bars');
    // A number written as text, as a CSV cell arrives when nothing parsed it.
    expect(toFigure(['3', ' 1.5 ', 2])?.points.map((p) => p.value)).toEqual([3, 1.5, 2]);
  });

  it('is none when there is nothing to plot -- but a title with no points is one: what a node says before there is anything', () => {
    for (const nothing of [null, 'just a sentence', { points: [] }, [], { points: [{ label: 'a', value: 'lots' }] }, ['3', '']]) {
      expect(toFigure(nothing), JSON.stringify(nothing)).toBeNull();
    }
    expect(toFigure({ kind: 'bars', title: 'Choose a CSV file to plot.', points: [] }))
      .toEqual({ kind: 'bars', title: 'Choose a CSV file to plot.', points: [] });
  });
});

describe('a chart the model drew itself', () => {
  it('takes an SVG document as the drawing, saying it is SVG where it does not, and is not fooled by text or points', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>';
    expect(asDrawing(svg)).toBe(svg);
    expect(asDrawing('<svg viewBox="0 0 10 10"></svg>')).toBe('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"></svg>');
    expect(asDrawing('just a sentence')).toBeNull();
    expect(asDrawing([{ label: 'a', value: 1 }])).toBeNull();
    expect(asDrawing('<svgnotreally>')).toBeNull();
  });

  it('is shown as a picture, never as markup in the page -- a graph can be handed on, a chart\'s value with it', () => {
    // What a pattern that strips scripts let through: a handler without
    // quotes, HTML inside foreignObject, an entity in "javascript:".
    for (const hostile of [
      '<svg><foreignObject><img src=x onerror=alert(document.domain)></foreignObject></svg>',
      '<svg><image href=x onerror=alert(1) /></svg>',
      '<svg><a href="java&#115;cript:alert(1)">x</a></svg>',
    ]) {
      const html = renderToStaticMarkup(createElement(PlotChart, { data: hostile, width: 200, height: 100 }));
      expect(html, hostile).toMatch(/^<div[^>]*><img src="data:image\/svg\+xml;charset=utf-8,[^"<>]*"[^>]*\/><\/div>$/);
      expect(html).toContain(drawingSource(asDrawing(hostile)!).replace(/&/g, '&amp;'));
    }
  });
});

describe('bars with names and values', () => {
  const points = ['Rent', 'Groceries', 'Transport'].map((label, i) => ({ label, value: [950, 274.4, 61.25][i] }));

  it('name a category in full where its name has the room, and a value as it is', () => {
    const html = renderToStaticMarkup(createElement(PlotChart, { data: { kind: 'bars', title: '', points }, width: 360, height: 180 }));
    for (const shown of ['>Rent<', '>Groceries<', '>Transport<', '>274.4<', '>61.25<', '>950<']) expect(html).toContain(shown);
    expect(html).not.toContain('…');
  });

  it('say a value to two decimals up to the thousands, and short beyond', () => {
    expect([274.4, 61.254, 950, 0, -3.5, 9999.99].map(valueLabel)).toEqual(['274.4', '61.25', '950', '0', '-3.5', '9999.99']);
    expect(valueLabel(1430000000)).toBe('1.4B');
    // Rounded before the unit is chosen: never 1000k.
    expect([999600, 999400, -999999999].map(valueLabel)).toEqual(['1M', '999k', '-1B']);
  });
});

describe('a donut', () => {
  it('is a whole ring, with its total, when one point holds everything', () => {
    const points = [{ label: 'a', value: 9960 }, { label: 'b', value: 0 }];
    const html = renderToStaticMarkup(createElement(PlotChart, { data: { kind: 'donut', title: '', points }, width: 360, height: 180 }));
    // An arc from a point to itself draws nothing: the ring is two circles.
    expect(html).toContain('fill-rule="evenodd"');
    expect(html.match(/<path d="M [^"]*Z M [^"]*Z"/g)).toHaveLength(1);
    expect(html).toContain('>10k<');
  });
});

describe('the names under columns', () => {
  it('are whole where there is room, and every other one where there is not -- never run into each other', () => {
    const months = ['2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08'].map((label, i) => ({ label, value: 10 + i }));
    const html = renderToStaticMarkup(createElement(PlotChart, { data: { kind: 'columns', title: '', points: months }, width: 360, height: 180 }));
    const named = months.filter((one) => html.includes(`>${one.label}<`)).map((one) => one.label);
    expect(named).toEqual(['2026-03', '2026-05', '2026-07']);
    expect(html).not.toContain('…');
  });
});

describe('what a step hands on under a key of its own', () => {
  it('is the figure or the drawing itself when it is all there is: { figure: … }', () => {
    const point = { label: 'a', value: 1 };
    expect(toFigure({ figure: { kind: 'donut', title: 'T', points: [point] } })).toEqual({ kind: 'donut', title: 'T', points: [point] });
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"></svg>';
    expect(asDrawing({ figure: svg })).toBe(svg);
    // But a figure with nothing else is still a figure, and two keys are not a wrapper.
    expect(toFigure({ points: [point] })?.points).toEqual([point]);
    expect(toFigure({ figure: 1, other: 2 })).toBeNull();
  });
});

describe('a row of a name and a number', () => {
  it('is a point, as a table row is: {word, count} needs no renaming', () => {
    expect(toFigure([{ word: 'the', count: 8 }, { word: 'and', count: 2 }])?.points).toEqual([{ label: 'the', value: 8 }, { label: 'and', value: 2 }]);
    expect(toFigure([{ a: 1, b: 2 }])).toBeNull();
    expect(toFigure([{ word: 'the' }])).toBeNull();
  });
});
