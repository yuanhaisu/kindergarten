/**
 * Teacher production DNA inventory (#290 / #303).
 *
 * Prototype design-face count is not production route count: notice list carries
 * three independently reviewed v1 faces, while baseline faces never become DNA.
 */
export const V1_FACES = [
  { face: '01-growth-create', route: 'pages/growth/create', designDir: 'teacher/01-growth-create' },
  { face: '02-home-feed', route: 'pages/index/index', designDir: 'teacher/02-home-feed' },
  { face: '08-notice-index', route: 'pages/notice/index', designDir: 'teacher/08-notice-index' },
  { face: '08a-notice-detail', route: 'pages/notice/index', designDir: 'teacher/08a-notice-detail' },
  { face: '08b-notice-receipts', route: 'pages/notice/index', designDir: 'teacher/08b-notice-receipts' },
  { face: '09-tasks-index', route: 'pages/tasks/index', designDir: 'teacher/09-tasks-index' },
  { face: '10-tasks-detail', route: 'pages/tasks/detail', designDir: 'teacher/10-tasks-detail' },
  { face: '10a-tasks-create', route: 'pages/tasks/create', designDir: 'teacher/10a-tasks-create' },
];

export const BASELINE_FACES = [
  { face: '03-notice-create', route: 'pages/notice/create', designDir: 'teacher/03-notice-create' },
  { face: '03a-notice-preview', route: 'pages/notice/create', designDir: 'teacher/03a-notice-preview' },
  { face: '03b-notice-templates', route: 'pages/notice/create', designDir: 'teacher/03b-notice-templates' },
  { face: '04-checkin', route: 'pages/doctor/checkin', designDir: 'teacher/04-checkin' },
  { face: '05-pickup', route: 'pages/pickup/index', designDir: 'teacher/05-pickup' },
  { face: '06-growth-index', route: 'pages/growth/index', designDir: 'teacher/06-growth-index' },
  { face: '07-growth-detail', route: 'pages/growth/detail', designDir: 'teacher/07-growth-detail' },
];

export const NO_DNA_ROUTES = [
  'pages/calendar/index',
  'pages/calendar/create',
  'pages/calendar/detail',
  'pages/leave/index',
  'pages/pickup/records',
  'pages/class/index',
  'pages/album/index',
  'pages/messages/index',
  'pages/more/index',
  'pages/profile/index',
  'pages/doctor/calendar',
  'pages/auth/login',
  'pages/auth/consent',
  'pages/kindergartens/index',
];

export const EXPECTED = {
  routes: 25,
  v1Routes: 6,
  v1Faces: 8,
  baselineRoutes: 5,
  baselineFaces: 7,
  noDnaRoutes: 14,
};

export default { v1Faces: V1_FACES, baselineFaces: BASELINE_FACES, noDnaRoutes: NO_DNA_ROUTES, expected: EXPECTED };
