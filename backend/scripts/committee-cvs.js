/**
 * Profils académiques et CV scientifiques détaillés pour les membres
 * des comités scientifiques de démonstration (CNIA 2027 & JECS 2026).
 */
export const COMMITTEE_PROFILES = {
  org: {
    academic_title: "Maître de Conférences A (MCA) · Présidente du Comité Scientifique",
    lab_unit: 'Laboratoire LRI — Équipe Systèmes Intelligents & IA',
    cv: {
      campus: 'Campus Sidi Amar — Annaba',
      faculty: 'Faculté de Technologie',
      department: "Département d'Informatique",
      lab: 'Laboratoire de Recherche en Informatique (LRI)',
      orcid: 'https://lri.univ-annaba.dz · Équipe IA & Données',
      supervision: 'Encadrement de thèses de Doctorat LMD & Masters IA',
      bio_fr: "Dr. Amina Benali est Enseignante-Chercheuse au Département d'Informatique de l'Université Badji Mokhtar - Annaba (Campus Sidi Amar) et membre permanente du Laboratoire LRI. Ses recherches portent sur l'apprentissage automatique fédéré, la fiabilité des systèmes intelligents et le traitement automatique des langues.",
      bio_en: 'Dr. Amina Benali is Associate Professor in Computer Science at Badji Mokhtar - Annaba University (Sidi Amar Campus) and senior researcher at LRI Lab, focusing on federated learning, trustworthy AI systems, and NLP.',
      domains: [
        'Apprentissage fédéré (Federated Learning)',
        'IA de confiance & Explicabilité',
        'Traitement Automatique du Langage Naturel',
        'Architecture des systèmes distribués',
      ],
      education: [
        { year: 'HDR / Doctorat', degree: 'Doctorat & Habilitation Universitaire en Informatique', institution: 'Université Badji Mokhtar - Annaba (UBMA)' },
        { year: 'Magister', degree: 'Magister en Informatique — Systèmes Intelligents', institution: 'Université Badji Mokhtar - Annaba (UBMA)' },
      ],
      experience: [
        { period: 'En cours', role: 'Présidente du Comité Scientifique — CNIA 2027 & JECS 2026', place: "Département d'Informatique, UBMA Annaba" },
        { period: 'En cours', role: 'Maître de Conférences A & Chercheuse au LRI', place: 'Campus Sidi Amar, UBMA Annaba' },
      ],
      publications: [
        { year: 2026, title: 'Détection d’anomalies par apprentissage fédéré sur capteurs IoT', venue: 'Actes CNIA / Revue RIST-CERIST' },
        { year: 2024, title: 'Lightweight Federated Distillation for Edge Industrial Monitoring', venue: 'International Journal of Intelligent Systems' },
      ],
    },
  },
  brahimi: {
    academic_title: "Maître de Conférences A (MCA) · Chercheur IA & Vision par Ordinateur",
    lab_unit: 'Laboratoire LRI — Faculté de Technologie',
    cv: {
      campus: 'Campus Sidi Amar — Annaba',
      faculty: 'Faculté de Technologie',
      department: "Département d'Électronique",
      lab: 'Laboratoire LRI / Traitement Signal & Image',
      orcid: 'ORCID · UBMA Annaba',
      supervision: 'Encadrement Doctorat en Vision par Ordinateur & Deep Learning',
      bio_fr: "Dr. Youcef Brahimi est Maître de Conférences au Département d'Électronique de la Faculté de Technologie (UBMA Annaba). Ses travaux portent sur l'intelligence artificielle, le Machine Learning appliqué et la vision par ordinateur pour l'imagerie et l'industrie.",
      bio_en: 'Dr. Youcef Brahimi is Associate Professor at the Faculty of Technology (UBMA Annaba), specializing in artificial intelligence, applied machine learning, and computer vision.',
      domains: [
        'Intelligence Artificielle',
        'Machine Learning',
        'Vision par ordinateur',
        'Traitement avancé des images',
      ],
      education: [
        { year: 'Doctorat', degree: 'Doctorat en Informatique & Vision par Ordinateur', institution: 'Université Badji Mokhtar - Annaba (UBMA)' },
      ],
      experience: [
        { period: 'En cours', role: 'Maître de Conférences A & Membre du Comité Scientifique', place: 'Faculté de Technologie, UBMA Annaba' },
      ],
      publications: [
        { year: 2025, title: 'Multi-Scale Attention Networks for Real-Time Defect Inspection', venue: 'IEEE Transactions on Industrial Informatics' },
        { year: 2023, title: 'Transfer Learning in Low-Resource Agricultural Vision Systems', venue: 'Pattern Recognition Letters' },
      ],
    },
  },
  aitali: {
    academic_title: 'Maître de Conférences A (MCA) · Cybersécurité & Cloud',
    lab_unit: 'Faculté des Sciences — Mathématiques & Sécurité',
    cv: {
      campus: 'Campus Sidi Amar — Annaba',
      faculty: 'Faculté des Sciences',
      department: 'Département de Mathématiques',
      lab: 'Équipe Sécurité des Systèmes & Cryptographie',
      orcid: 'ORCID · Faculté des Sciences UBMA',
      supervision: 'Encadrement en Détection d’intrusions, Cloud Security & Cryptographie',
      bio_fr: "Dr. Sofiane Ait Ali est Maître de Conférences à la Faculté des Sciences de l'Université Badji Mokhtar - Annaba. Il travaille sur la détection d'intrusions zero-day, la sécurité des infrastructures cloud et les protocoles cryptographiques légers.",
      bio_en: 'Dr. Sofiane Ait Ali is Associate Professor at the Faculty of Sciences (UBMA Annaba), conducting research on intrusion detection, cloud security, and lightweight cryptography.',
      domains: [
        'Cybersécurité',
        'Détection d’intrusions Zero-Day',
        'Cloud Security',
        'Cryptographie appliquée',
      ],
      education: [
        { year: 'Doctorat', degree: 'Doctorat en Sécurité Informatique & Mathématiques Appliquées', institution: 'Université Badji Mokhtar - Annaba (UBMA)' },
      ],
      experience: [
        { period: 'En cours', role: 'Maître de Conférences A & Coordinateur Pédagogique Sécurité', place: 'Faculté des Sciences, UBMA Annaba' },
      ],
      publications: [
        { year: 2025, title: 'Behavioral Zero-Day Intrusion Detection for University Campus Networks', venue: 'Journal of Network and Computer Applications' },
        { year: 2024, title: 'Verifiable Encrypted Storage Protocols for Hybrid Academic Clouds', venue: 'Computers & Security' },
      ],
    },
  },
  belkacem: {
    academic_title: "Professeur des Universités (Pr.) · Systèmes Embarqués & IA",
    lab_unit: 'Faculté des Sciences de l’Ingénieur (FSI)',
    cv: {
      campus: 'Campus Sidi Amar — Annaba',
      faculty: 'Faculté des Sciences de l’Ingénieur',
      department: 'Département de Génie Mécanique / Systèmes',
      lab: 'Équipe Systèmes Embarqués & IA Appliquée',
      orcid: 'ORCID · FSI UBMA Annaba',
      supervision: 'Direction de thèses en Systèmes Embarqués Intelligents & Edge AI',
      bio_fr: "Pr. Hakim Belkacem est Professeur des Universités à la Faculté des Sciences de l'Ingénieur (UBMA Annaba). Ses recherches couvrent l'intelligence artificielle embarquée (Edge AI), les capteurs intelligents et le contrôle industriel.",
      bio_en: 'Prof. Hakim Belkacem is Full Professor at the Faculty of Engineering Sciences (UBMA Annaba), focusing on embedded systems, Edge AI, and industrial automation.',
      domains: [
        'Systèmes embarqués',
        'IA appliquée (Edge AI)',
        'Contrôle & Automatisation industrielle',
      ],
      education: [
        { year: 'Doctorat d’État', degree: 'Doctorat en Génie Électrique & Systèmes Embarqués', institution: 'Université Badji Mokhtar - Annaba (UBMA)' },
      ],
      experience: [
        { period: 'En cours', role: 'Professeur & Président de jurys scientifiques', place: 'Faculté des Sciences de l’Ingénieur, UBMA Annaba' },
      ],
      publications: [
        { year: 2024, title: 'Hardware-Aware Neural Compression for Microcontroller Sensor Nodes', venue: 'Microprocessors and Microsystems' },
      ],
    },
  },
  lyon: {
    academic_title: 'Professeure des Universités (Pr.) · Chercheuse Internationale',
    lab_unit: 'Université Claude Bernard Lyon 1',
    cv: {
      campus: 'Campus de la Doua — Villeurbanne, Lyon',
      faculty: 'UFR Informatique',
      department: 'Département Informatique — Lyon 1',
      lab: 'Laboratoire d’Informatique — Équipe Deep Learning & NLP',
      orcid: 'https://univ-lyon1.fr · Coopération Internationale',
      supervision: 'Co-directions de thèses internationales en NLP, Éthique de l’IA & Deep Learning',
      bio_fr: "Pr. Claire Martin est Professeure des Universités en informatique à l'Université Claude Bernard Lyon 1. Ses travaux internationaux portent sur le Deep Learning, le traitement automatique du langage (NLP) et l'éthique de l'intelligence artificielle en milieu académique.",
      bio_en: 'Prof. Claire Martin is Full Professor of Computer Science at Université Claude Bernard Lyon 1, specializing in deep learning, NLP, and trustworthy AI ethics.',
      domains: [
        'Intelligence Artificielle',
        'Deep Learning',
        'Traitement du Langage (NLP)',
        'Éthique & Gouvernance de l’IA',
      ],
      education: [
        { year: 'HDR / Doctorat', degree: 'Doctorat & Habilitation Universitaire en Informatique', institution: 'Université Claude Bernard Lyon 1' },
      ],
      experience: [
        { period: 'En cours', role: 'Professeure des Universités & Conférencière invitée CNIA 2027', place: 'Université Claude Bernard Lyon 1' },
      ],
      publications: [
        { year: 2025, title: 'Ethical Alignment and Transparency Audits for Large Scientific Language Models', venue: 'ECML / PKDD Conference Proceedings' },
        { year: 2023, title: 'Low-Resource Multilingual NLP for Scientific Knowledge Graphs', venue: 'Computational Linguistics' },
      ],
    },
  },
  paris: {
    academic_title: 'Professeur des Universités (Pr.) · Sorbonne Université',
    lab_unit: 'Sorbonne Université — Sécurité & Réseaux',
    cv: {
      campus: 'Campus Pierre et Marie Curie — Paris',
      faculty: 'Faculté des Sciences et Ingénierie',
      department: 'Département Informatique & Réseaux',
      lab: 'Équipe Cryptographie & Sécurité Réseaux',
      orcid: 'https://sorbonne-universite.fr · Réseaux & Sécurité',
      supervision: 'Co-directions internationales en cybersécurité et cryptographie',
      bio_fr: "Pr. Jean-Luc Moreau est Professeur des Universités à Sorbonne Université (Paris). Expert international invité au comité scientifique de CNIA 2027, il dirige des travaux en cryptographie post-quantique et sécurité des réseaux.",
      bio_en: 'Prof. Jean-Luc Moreau is Full Professor at Sorbonne Université (Paris), serving on the international scientific committee of CNIA 2027 in cryptography and network security.',
      domains: [
        'Cybersécurité',
        'Cryptographie post-quantique',
        'Sécurité des réseaux avancés',
      ],
      education: [
        { year: 'HDR / Doctorat', degree: 'Doctorat en Informatique — Cryptographie & Sécurité', institution: 'Sorbonne Université, Paris' },
      ],
      experience: [
        { period: 'En cours', role: 'Professeur des Universités & Membre externe du Comité Scientifique', place: 'Sorbonne Université, Paris' },
      ],
      publications: [
        { year: 2025, title: 'Post-Quantum Key Exchange Benchmarks in High-Throughput Campus Backbones', venue: 'IEEE Symposium on Security & Privacy Workshops' },
      ],
    },
  },
};
