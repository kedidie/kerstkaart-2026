/**
 * ============================================================
 *  CONFIGURATIE — pas hier alles aan voor een nieuwe kaart.
 *  (Alles wat je normaal wil wijzigen staat in dit ene bestand.)
 * ============================================================
 *
 * Coördinatenstelsel van de AR-scène (MindAR-anker):
 *   - Oorsprong (0,0,0) = MIDDEN van de kaart.
 *   - X naar rechts, Y naar boven (in het vlak van de kaart),
 *     Z loodrecht uit de kaart naar de kijker toe.
 *   - De BREEDTE van de kaart = 1 eenheid.
 *     De hoogte = hoogte/breedte van de afbeelding (bv. 0.69 voor liggend A6).
 */
export const CONFIG = {
  // ---- Tracking -------------------------------------------------------
  tracking: {
    // .mind-bestand gemaakt met tools/compile-target.html
    targetFile: './targets/christmas-card.mind',
    // Index van het doel binnen het .mind-bestand (0 bij één afbeelding)
    targetIndex: 0,
    // Hoogte/breedte-verhouding van de kaartafbeelding (enkel gebruikt voor
    // plaatsing van effecten; wordt overschreven als de .mind geladen is).
    aspect: 512 / 738,
    // Filter tegen trillen: lager = stabieler maar trager (MindAR one-euro filter)
    filterMinCF: 0.0001,
    filterBeta: 0.001,
    // Aantal frames vóór 'gevonden' / vóór 'verloren' (tolerantie bij slecht licht)
    warmupTolerance: 5,
    missTolerance: 10,
  },

  // ---- Scènes ------------------------------------------------------------
  // De gebruiker wisselt tussen deze scènes met de knoppen onderaan.
  // Volgorde = volgorde van de knoppen. Beschikbare types:
  //   'model'    → 3D-model (GLB) op de kaart, optioneel met sneeuw erboven
  //   'snowfall' → het sneeuwt "in" de kaart: vlokken over het kaartvlak,
  //                een groeiend sneeuwlaagje onderaan en een ijsrand
  //   'overlay'  → 2D-afbeelding exact over de kaart (zelfde verhouding als
  //                de kaart; transparante delen laten de echte kaart zien)
  // Directe link naar een scène: ...?scene=<id>
  defaultScene: 'kerstscene',
  scenes: [
    {
      id: 'kerstscene',
      label: 'Kerstscène',
      icon: '🎄',
      type: 'model',
      model: {
        file: './models/christmas-scene.glb',
        // Transform t.o.v. het midden van de kaart (in kaart-eenheden, graden)
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 90, y: 0, z: 0 }, // 90° rond X: model "staat rechtop" op een kaart die plat ligt
        scale: 1,
        playAnimations: true, // speel alle animaties uit het GLB-bestand af
        animationSpeed: 1,
        popIn: true, // laat het model "opspringen" wanneer de kaart gevonden wordt
        popInDuration: 0.6, // seconden
      },
      // Sneeuw die boven de kaart naar beneden valt (null = geen sneeuw)
      snow: {
        count: 350, // aantal vlokken (houd < 1000 voor oudere toestellen)
        size: 0.025, // grootte van een vlok (kaart-eenheden)
        speed: 0.12, // valsnelheid (eenheden per seconde)
        wind: 0.03, // zijwaartse drift
        area: { width: 1.3, depth: 1.0, height: 1.1 }, // volume boven de kaart
        color: '#ffffff',
      },
    },
    {
      id: 'sneeuw',
      label: 'Sneeuw',
      icon: '❄️',
      type: 'snowfall',
      flakes: 450, // aantal vlokken
      size: 0.028, // grootte van de grootste vlokken
      speed: 0.09, // valsnelheid (kaart-eenheden per seconde)
      wind: 0.04,
      pile: { maxHeight: 0.07, growSeconds: 25 }, // sneeuwlaagje onderaan (null = uit)
      frost: { opacity: 0.85, fadeSeconds: 3 }, // ijsrand langs de randen (null = uit)
    },
    {
      id: 'kerstmannen',
      label: 'Kerstmannen',
      icon: '🎅',
      type: 'overlay',
      image: './assets/images/santas.webp',
      fadeSeconds: 0.8, // inblenden wanneer de kaart gevonden wordt
      offsetZ: 0.002, // heel licht boven de kaart (voorkomt flikkeren)
    },
  ],

  // ---- Weergave / prestaties ---------------------------------------------
  render: {
    maxPixelRatio: 2, // beperk resolutie voor batterij/prestaties
    antialias: true,
    toneMappingExposure: 1.1,
  },

  // ---- Teksten (Nederlands) ----------------------------------------------
  text: {
    pageTitle: 'Vrolijk Kerstfeest!',
    welcomeTitle: 'Vrolijk Kerstfeest!',
    welcomeSubtitle: 'Er zit een verrassing verstopt in deze kaart…',
    welcomeInstructions: [
      'Tik op de knop hieronder.',
      'Geef toestemming om de camera te gebruiken.',
      'Richt je camera op de kerstkaart en houd ze volledig in beeld.',
      'Wissel van verrassing met de knoppen onderaan.',
    ],
    sceneBarLabel: 'Kies een scène',
    startButton: 'Start de magie ✨',
    loading: 'Even geduld, de kerstmagie wordt geladen…',
    scanning: 'Richt je camera op de kerstkaart',
    scanningHint: 'Zorg voor voldoende licht en houd de volledige kaart in beeld.',
    found: 'Gevonden! 🎄',
    exitButton: 'Stoppen',
    muteOn: 'Geluid aan',
    muteOff: 'Geluid uit',
    backButton: 'Terug naar begin',
    retryButton: 'Opnieuw proberen',
    footer: 'Werkt het best in Chrome (Android) of Safari (iPhone).',
    errors: {
      insecure:
        'Deze pagina moet via een beveiligde verbinding (https://) geopend worden om de camera te kunnen gebruiken.',
      noCamera:
        'Je browser ondersteunt geen camera-toegang. Open deze pagina in Chrome (Android) of Safari (iPhone).',
      oldBrowser:
        'Je browser is te oud voor deze ervaring. Werk je toestel bij of gebruik een recente versie van Chrome (Android) of Safari (iPhone, iOS 16.4 of nieuwer).',
      noWebGL:
        'Je toestel of browser ondersteunt geen 3D-weergave (WebGL). Probeer een andere browser of een recenter toestel.',
      inApp:
        'Je opent deze pagina in een app (bv. Facebook, Instagram of een QR-scanner). Open de link in Chrome of Safari voor de beste ervaring: tik op ⋮ of ⋯ en kies "Openen in browser".',
      permissionDenied:
        'Je hebt geen toestemming gegeven om de camera te gebruiken. Sta de camera toe in de instellingen van je browser (tik op het slotje of "aA" naast het webadres) en probeer opnieuw.',
      cameraNotFound: 'Er werd geen camera gevonden op dit toestel.',
      cameraInUse:
        'De camera wordt al gebruikt door een andere app. Sluit die app en probeer opnieuw.',
      cameraGeneric: 'De camera kon niet gestart worden. Probeer het opnieuw.',
      targetLoad:
        'De herkenningsgegevens van de kaart konden niet geladen worden. Controleer je internetverbinding en probeer opnieuw.',
      modelLoad: 'Het 3D-model kon niet geladen worden; we tonen een eenvoudige versie.',
      sceneLoad: 'Deze scène kon niet geladen worden. Probeer een andere.',
      generic: 'Er ging iets mis. Probeer het opnieuw.',
    },
  },

  // ---- Audio (optioneel) --------------------------------------------------
  audio: {
    // Achtergrondmuziek: zet een bestand in assets/audio/ en vul het pad in, bv.
    // './assets/audio/jingle.mp3'. null = geen muziek.
    music: null,
    musicVolume: 0.5,
    // Klein belletje (gesynthetiseerd, geen bestand nodig) wanneer de kaart gevonden wordt
    chimeOnFound: true,
    // Geluid standaard aan? (Browsers laten geluid pas toe na een tik — de startknop telt.)
    enabledByDefault: true,
  },

  // ---- Welkomstscherm-effect ------------------------------------------------
  welcomeSnow: {
    enabled: true,
    flakes: 80,
  },
};
