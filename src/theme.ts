import type { AreaKind } from './citydata.ts'

export interface Theme {
  id: 'day' | 'night'
  void: string
  land: string
  areas: Record<AreaKind, string>
  shore: string
  building: [low: string, high: string]
  buildingEdge: string
  pavement: string
  casing: string
  road: Record<string, string>
  minor: string
  closed: string
  centre: string
  arrow: string
  rail: string
  tree: [string, string]
  text: string
  halo: string
  roadHalo: string
  poi: Record<string, string>
  snake: { body: string; back: string; mark: string; edge: string; glow: string | null }
  guide: string
}

export const DAY: Theme = {
  id: 'day',
  void: '#22323a',
  land: '#eef0ec',
  areas: {
    water: '#93cfee', park: '#c3e5a8', grass: '#d3ebbd', wood: '#a9d596', sand: '#f4e4b0', pitch: '#aadda0',
    cemetery: '#cbe0bd', campus: '#ece6ee', commercial: '#eeeae9', industrial: '#e3e2ea', railway: '#dfdfe4',
    plaza: '#e3e1dc', pier: '#dcd9d2', parking: '#e2e5ea',
  },
  shore: '#5fb0dc',
  building: ['#ebe1d0', '#d9d3d3'],
  buildingEdge: '#cfc3ae',
  pavement: '#dcdeda',
  casing: '#a9a79f',
  road: {
    motorway: '#7fb2ee', trunk: '#ff9d5c', primary: '#ffc83d', secondary: '#ffe07a', tertiary: '#fff2b8', other: '#ffffff',
  },
  minor: '#fbfbf9',
  closed: '#e2e3e1',
  centre: 'rgba(90,85,70,.45)',
  arrow: '#4d5b66',
  rail: '#8c8f98',
  tree: ['#7fbf6a', '#a4d68f'],
  text: '#26323a',
  halo: 'rgba(255,255,255,.92)',
  roadHalo: 'rgba(255,255,255,.95)',
  poi: {
    transit: '#1553a6', culture: '#7a4419', civic: '#5a5f78', food: '#c2571a', stay: '#9a4a86', faith: '#6b6257',
    place: '#3c4a54', green: '#2f7530', water: '#1f6f9f',
  },
  snake: { body: '#0d8a4f', back: '#19b266', mark: '#f4ee5e', edge: '#05331d', glow: null },
  guide: '#1b5fd6',
}

export const NIGHT: Theme = {
  id: 'night',
  void: '#070b11',
  land: '#18222e',
  areas: {
    water: '#0d3a57', park: '#1c3a30', grass: '#1d352d', wood: '#1b4032', sand: '#3a3a30', pitch: '#22463a',
    cemetery: '#20332d', campus: '#1f2736', commercial: '#1b2532', industrial: '#1d2433', railway: '#1d2430',
    plaza: '#222e3b', pier: '#2a3541', parking: '#1c2734',
  },
  shore: '#1b6187',
  building: ['#273545', '#3b4b60'],
  buildingEdge: '#35475a',
  pavement: '#202c3a',
  casing: '#0e1620',
  road: {
    motorway: '#4a74ad', trunk: '#a8653a', primary: '#a5803a', secondary: '#7d6c43', tertiary: '#5d6058', other: '#4b5a6b',
  },
  minor: '#2f3c4b',
  closed: '#2a3542',
  centre: 'rgba(240,235,210,.3)',
  arrow: '#c4d2de',
  rail: '#596777',
  tree: ['#24563f', '#2f6a4c'],
  text: '#e4ebf1',
  halo: 'rgba(12,18,26,.9)',
  roadHalo: 'rgba(16,24,33,.9)',
  poi: {
    transit: '#6aa8f5', culture: '#d79a63', civic: '#a3aac6', food: '#ef9558', stay: '#d38fc3', faith: '#b9ae9f',
    place: '#c3cfd9', green: '#83c784', water: '#73b9e0',
  },
  snake: { body: '#1fc46f', back: '#4be892', mark: '#fff56b', edge: '#04170d', glow: 'rgba(74,240,150,.35)' },
  guide: '#7db4ff',
}

export const isDark = (t: Theme) => t.id === 'night'
