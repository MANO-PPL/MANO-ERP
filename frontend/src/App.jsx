import React, { Suspense, lazy } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useSearchParams } from 'react-router-dom';
import MainLayout from './components/layout/MainLayout';
import PageSkeleton from './components/PageSkeleton';
import LoadingScreen from './components/LoadingScreen';
import ErrorBoundary from './components/ErrorBoundary';
import { lazyWithRetry } from './utils/lazyWithRetry';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import { customToast } from './utils/toast';
import { toast as reactToastify, ToastContainer } from 'react-toastify';
import MobilePilotLayout from './mobile/routing/MobilePilotLayout';
import ResponsiveRoute from './mobile/routing/ResponsiveRoute';
import DevRoute from './components/DevRoute';
import AccessRestricted from './pages/Auth/AccessRestricted';
import NotFoundPage from './pages/Auth/NotFoundPage';
import { loadMobileProjects } from './mobile/hooks/useMobileProjects';
import 'react-toastify/dist/ReactToastify.css';

// Intercept react-toastify calls platform-wide to use MANO-ERP custom Toast
if (reactToastify) {
  reactToastify.success = (msg, opts) => customToast.success(msg, typeof opts === 'string' ? opts : 'Success');
  reactToastify.error = (msg, opts) => customToast.error(msg, typeof opts === 'string' ? opts : 'Error');
  reactToastify.warning = (msg, opts) => customToast.warning(msg, typeof opts === 'string' ? opts : 'Warning');
  reactToastify.warn = (msg, opts) => customToast.warn(msg, typeof opts === 'string' ? opts : 'Warning');
  reactToastify.info = (msg, opts) => customToast.info(msg, typeof opts === 'string' ? opts : 'Info');
}

// â”€â”€â”€ Lazy-loaded pages with resilient chunk retries & navigation structure â”€â”€
const Dashboard = lazyWithRetry(() => import('./pages/Dashboard'), 'dashboard');
const Projects = lazyWithRetry(() => import('./pages/Projects'), 'projects');
const CreateProject = lazyWithRetry(() => import('./pages/Projects/CreateProject'), 'create_project');
const ProjectDetails = lazyWithRetry(() => import('./pages/ProjectDetails/ProjectDetails'), 'project_details');
const VendorsList = lazyWithRetry(() => import('./pages/Vendors/VendorsList'), 'vendors');
const ResourcesList = lazyWithRetry(() => import('./pages/Resources/ResourceList'), 'resources');
const ResourceRate = lazyWithRetry(() => import('./pages/Resources/ResourceRate'), 'resource_rate');
const UnitsList = lazyWithRetry(() => import('./pages/Units/UnitsPage'), 'units');
const VendorBulkUpload = lazyWithRetry(() => import('./pages/Vendors/VendorBulkUpload'), 'vendor_upload');
const ResourceBulkUpload = lazyWithRetry(() => import('./pages/Resources/ResourceBulkUpload'), 'resource_upload');
const ClientsList = lazyWithRetry(() => import('./pages/Clients/ClientsList'), 'clients');
const ClientBulkUpload = lazyWithRetry(() => import('./pages/Clients/ClientBulkUpload'), 'client_upload');
const VendorClientListPage = lazyWithRetry(() => import('./pages/Parties/VendorClientListPage'), 'vendor_client_list');
const InteractionsPage = lazyWithRetry(() => import('./pages/Interactions/InteractionsPage'), 'interactions');
const CollaborationPage = lazyWithRetry(() => import('./pages/Collaboration/CollaborationPage'), 'collaboration');
const AdminPage = lazyWithRetry(() => import('./pages/Admin/AdminPage'), 'admin');
const SettingsPage = lazyWithRetry(() => import('./pages/Settings/SettingsPage'), 'settings');
const EmployeeBulkUpload = lazyWithRetry(() => import('./pages/Admin/EmployeeBulkUpload'), 'employee_upload');
const Login = lazyWithRetry(() => import('./pages/Auth/Login'), 'login');
const DrawingTest = lazyWithRetry(() => import('./pages/DrawingTest/DrawingTest'), 'drawing_test');
const SpreadsheetPage = lazyWithRetry(() => import('./pages/Spreadsheets/SpreadsheetPage'), 'spreadsheets');
const LocationLab = lazyWithRetry(() => import('./pages/Dev/LocationLab'), 'location_lab');
const CatalogLab = lazyWithRetry(() => import('./pages/Dev/CatalogLab'), 'catalog_lab');
// â”€â”€â”€ Lazy-loaded pages â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const MobileMainLayout = lazy(() => import('./mobile/layout/MobileMainLayout'));
const MobileLogin = lazy(() => import('./mobile/pages/Auth/MobileLogin'));
const MobileDashboard = lazy(() => import('./mobile/pages/MobileDashboard'));
const MobileProjects = lazy(() => import('./mobile/pages/Projects/MobileProjects'));
const MobileProjectForm = lazy(() => import('./mobile/pages/Projects/MobileProjectForm'));
const MobileProjectShell = lazy(() => import('./mobile/pages/ProjectDetails/MobileProjectShell'));
const MobileVendors = lazy(() => import('./mobile/pages/Vendors/MobileVendors'));
const MobileVendorBulkUpload = lazy(() => import('./mobile/pages/Vendors/MobileVendorBulkUpload'));
const MobileClients = lazy(() => import('./mobile/pages/Clients/MobileClients'));
const MobileClientBulkUpload = lazy(() => import('./mobile/pages/Clients/MobileClientBulkUpload'));
const MobileResources = lazy(() => import('./mobile/pages/Resources/MobileResources'));
const MobileResourceBulkUpload = lazy(() => import('./mobile/pages/Resources/MobileResourceBulkUpload'));
const MobileCadViewer = lazy(() => import('./mobile/pages/ProjectDetails/CAD/MobileCadViewer'));
const MobileCollaboration = lazy(() => import('./mobile/pages/Collaboration/MobileCollaboration'));
const MobileAdmin = lazy(() => import('./mobile/pages/Admin/MobileAdmin'));
const MobileEmployeeBulkUpload = lazy(() => import('./mobile/pages/Admin/MobileEmployeeBulkUpload'));
const MobileGlobalSpreadsheets = lazy(() => import('./mobile/pages/Spreadsheets/MobileGlobalSpreadsheets'));
const Profile = lazyWithRetry(() => import('./pages/Profile/Profile'), 'profile');
const MobileProfile = lazy(() => import('./mobile/pages/Profile/MobileProfile'));

import { MOBILE_NAV_ITEMS } from './mobile/layout/mobileNavigation';
import { projectApi } from './services/projectApi';
import { getProjectPermissionLevel } from './mobile/pages/ProjectDetails/mobileProjectModules';
import './index.css';

// Protected Route Wrapper
const ProtectedRoute = ({ children, pageId, requiredLevel = 1 }) => {
  const { user, loading, hasPermission } = useAuth();

  if (loading) {
    return <LoadingScreen message="Securing connection..." />;
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (pageId && !hasPermission(pageId, requiredLevel)) {
    const landing = MOBILE_NAV_ITEMS.find(item => hasPermission(item.pageId));
    return (
      <AccessRestricted
        type="permission_denied"
        title="Access Restricted"
        message="You do not have the required permission level to access this section."
        redirectTo={landing?.path || '/'}
        redirectLabel={landing ? `Go to ${landing.label || 'Home'}` : 'Go to Dashboard'}
        countdownSeconds={8}
      />
    );
  }

  return children;
};

const isDevLabEnabled = import.meta.env.VITE_ENABLE_DEV_LAB === 'true';

function DrawingAccess({ children }) {
  const { isAdmin } = useAuth();
  const [params] = useSearchParams();
  const projectId = params.get('projectId');
  const [decision, setDecision] = React.useState(null);
  React.useEffect(() => {
    if (isAdmin || !projectId) return;
    let current = true;
    projectApi.getProject(projectId).then(result => {
      if (current) setDecision({ projectId, allowed: result.success && getProjectPermissionLevel(result.projectPermissions, 'Drawings') >= 1 });
    }).catch(() => { if (current) setDecision({ projectId, allowed: false }); });
    return () => { current = false; };
  }, [projectId, isAdmin]);
  if (isAdmin) return children;
  if (projectId && decision?.projectId !== projectId) return <LoadingScreen />;
  return projectId && decision?.allowed ? children : <Navigate to="/projects" replace />;
}

function App() {
  React.useEffect(() => {
    Object.keys(sessionStorage).forEach(key => {
      if (key.startsWith('crm_')) {
        sessionStorage.removeItem(key);
      }
    });
  }, []);

  return (
    <ErrorBoundary>
      <AuthProvider>
        <ToastProvider>
          <Router>
          <Routes>
            <Route path="/login" element={
              <Suspense fallback={<PageSkeleton variant="grid" />}>
                <ResponsiveRoute mobile={<MobileLogin />} desktop={<Login />} />
              </Suspense>
            } />
            <Route path="/" element={
              <ProtectedRoute>
                <MobilePilotLayout
                  mobile={
                    <Suspense fallback={<LoadingScreen message="Loading mobile workspace..." />}>
                      <MobileMainLayout loadProjects={loadMobileProjects} />
                    </Suspense>
                  }
                  desktop={<MainLayout />}
                />
              </ProtectedRoute>
            }>
              <Route index element={
                <ProtectedRoute>
                <Suspense fallback={<PageSkeleton variant="grid" />}>
                  <ResponsiveRoute mobile={<MobileDashboard />} desktop={<Dashboard />} />
                </Suspense>
                </ProtectedRoute>
              } />
              <Route path="projects" element={
                <ProtectedRoute pageId="projects">
                  <Suspense fallback={<PageSkeleton variant="grid" />}>
                    <ResponsiveRoute
                      mobile={<MobileProjects loadProjects={loadMobileProjects} />}
                      desktop={<Projects />}
                    />
                  </Suspense>
                </ProtectedRoute>
              } />
              <Route path="projects/create" element={
                <ProtectedRoute pageId="projects" requiredLevel={2}>
                  <Suspense fallback={<PageSkeleton variant="form" />}>
                    <ResponsiveRoute mobile={<MobileProjectForm />} desktop={<CreateProject />} />
                  </Suspense>
                </ProtectedRoute>
              } />
              <Route path="projects/new" element={
                <ProtectedRoute pageId="projects" requiredLevel={2}>
                  <Suspense fallback={<PageSkeleton variant="form" />}>
                    <ResponsiveRoute mobile={<MobileProjectForm />} desktop={<CreateProject />} />
                  </Suspense>
                </ProtectedRoute>
              } />
              <Route path="projects/:id" element={
                <ProtectedRoute pageId="projects">
                  <Suspense fallback={<PageSkeleton variant="grid" />}>
                    <ResponsiveRoute mobile={<MobileProjectShell />} desktop={<ProjectDetails />} />
                  </Suspense>
                </ProtectedRoute>
              } />
              <Route path="vendors" element={
                <ProtectedRoute pageId="vendors">
                  <Suspense fallback={<PageSkeleton variant="table" />}>
                    <ResponsiveRoute mobile={<MobileVendors />} desktop={<VendorsList />} />
                  </Suspense>
                </ProtectedRoute>
              } />
              <Route path="vendors/bulk-upload" element={
                <ProtectedRoute pageId="vendors" requiredLevel={2}>
                  <Suspense fallback={<PageSkeleton variant="table" />}>
                    <ResponsiveRoute mobile={<MobileVendorBulkUpload />} desktop={<VendorBulkUpload />} />
                  </Suspense>
                </ProtectedRoute>
              } />
              <Route path="resources" element={
                <ProtectedRoute pageId="resources">
                  <Suspense fallback={<PageSkeleton variant="table" />}>
                    <ResponsiveRoute mobile={<MobileResources />} desktop={<ResourcesList />} />
                  </Suspense>
                </ProtectedRoute>
              } />
              <Route path="resources/bulk-upload" element={
                <ProtectedRoute pageId="resources" requiredLevel={2}>
                  <Suspense fallback={<PageSkeleton variant="table" />}>
                    <ResponsiveRoute mobile={<MobileResourceBulkUpload />} desktop={<ResourceBulkUpload />} />
                  </Suspense>
                </ProtectedRoute>
              } />
              <Route path="resource-rate" element={<Navigate to="/resources?tab=rates" replace />} />
              <Route path="units" element={<ProtectedRoute pageId="units"><Suspense fallback={<PageSkeleton />}><UnitsList /></Suspense></ProtectedRoute>} />
              <Route path="catalog" element={<ProtectedRoute><Suspense fallback={<PageSkeleton variant="table" />}>{React.createElement(window._CatPage || (window._CatPage = lazyWithRetry(() => import('./pages/Catalog/CatalogPage'), 'catalog')))}</Suspense></ProtectedRoute>} />
              <Route path="spreadsheets" element={
                <ProtectedRoute pageId="spreadsheets">
                  <Suspense fallback={<PageSkeleton variant="table" />}>
                    <ResponsiveRoute mobile={<MobileGlobalSpreadsheets />} desktop={<SpreadsheetPage />} />
                  </Suspense>
                </ProtectedRoute>
              } />
              <Route path="collaboration" element={
                <ProtectedRoute pageId="collaboration">
                  <Suspense fallback={<PageSkeleton variant="table" />}>
                    <ResponsiveRoute mobile={<MobileCollaboration />} desktop={<CollaborationPage />} />
                  </Suspense>
                </ProtectedRoute>
              } />
              <Route path="admin" element={
                <ProtectedRoute pageId="admin">
                  <Suspense fallback={<PageSkeleton variant="table" />}>
                    <ResponsiveRoute mobile={<MobileAdmin />} desktop={<AdminPage />} />
                  </Suspense>
                </ProtectedRoute>
              } />
              <Route path="settings" element={
                <ProtectedRoute pageId="admin">
                  <Suspense fallback={<PageSkeleton />}>
                    <SettingsPage />
                  </Suspense>
                </ProtectedRoute>
              } />
              <Route path="employees/bulk" element={
                <ProtectedRoute pageId="admin" requiredLevel={2}>
                  <Suspense fallback={<PageSkeleton variant="table" />}>
                    <ResponsiveRoute mobile={<MobileEmployeeBulkUpload />} desktop={<EmployeeBulkUpload />} />
                  </Suspense>
                </ProtectedRoute>
              } />
              <Route path="admin/bulk" element={
                <ProtectedRoute pageId="admin" requiredLevel={2}>
                  <Suspense fallback={<PageSkeleton variant="table" />}>
                    <ResponsiveRoute mobile={<MobileEmployeeBulkUpload />} desktop={<EmployeeBulkUpload />} />
                  </Suspense>
                </ProtectedRoute>
              } />
              <Route path="clients" element={
                <ProtectedRoute pageId="clients">
                  <Suspense fallback={<PageSkeleton variant="table" />}>
                    <ResponsiveRoute mobile={<MobileClients />} desktop={<ClientsList />} />
                  </Suspense>
                </ProtectedRoute>
              } />
              <Route path="clients/bulk-upload" element={
                <ProtectedRoute pageId="clients" requiredLevel={2}>
                  <Suspense fallback={<PageSkeleton variant="table" />}>
                    <ResponsiveRoute mobile={<MobileClientBulkUpload />} desktop={<ClientBulkUpload />} />
                  </Suspense>
                </ProtectedRoute>
              } />
              <Route path="vendor-client-list" element={
                <ProtectedRoute>
                  <Suspense fallback={<PageSkeleton variant="table" />}>
                    <VendorClientListPage />
                  </Suspense>
                </ProtectedRoute>
              } />
              <Route path="interactions" element={
                <ProtectedRoute>
                  <Suspense fallback={<PageSkeleton variant="table" />}>
                    <InteractionsPage />
                  </Suspense>
                </ProtectedRoute>
              } />
              <Route path="profile" element={
                <ProtectedRoute>
                  <Suspense fallback={<PageSkeleton variant="form" />}>
                    <ResponsiveRoute mobile={<MobileProfile />} desktop={<Profile />} />
                  </Suspense>
                </ProtectedRoute>
              } />
              <Route path="drawing-test" element={
                <ProtectedRoute pageId="projects">
                  <Suspense fallback={<PageSkeleton variant="table" />}>
                    <DrawingAccess><ResponsiveRoute mobile={<MobileCadViewer />} desktop={<DrawingTest />} /></DrawingAccess>
                  </Suspense>
                </ProtectedRoute>
              } />
            </Route>
            <Route path="/drawing-viewer" element={
              <ProtectedRoute pageId="projects">
                <Suspense fallback={<PageSkeleton variant="table" />}>
                  <DrawingAccess><ResponsiveRoute mobile={<MobileCadViewer />} desktop={<DrawingTest />} /></DrawingAccess>
                </Suspense>
              </ProtectedRoute>
            } />
            {/* Dev Labs: Only registered in router when enabled; otherwise treated as completely unknown routes */}
            {isDevLabEnabled && (
              <>
                <Route path="/dev/location-lab" element={
                  <DevRoute>
                    <Suspense fallback={<PageSkeleton variant="table" />}>
                      <LocationLab />
                    </Suspense>
                  </DevRoute>
                } />
                <Route path="/dev/catalog-lab" element={
                  <DevRoute>
                    <Suspense fallback={<PageSkeleton variant="table" />}>
                      <CatalogLab />
                    </Suspense>
                  </DevRoute>
                } />
              </>
            )}
            {/* Catch-all 404 Route: Prevents blank screens for undefined routes */}
            <Route path="*" element={<NotFoundPage countdownSeconds={5} />} />
          </Routes>
        </Router>
        <ToastContainer position="bottom-center" autoClose={3000} limit={2} hideProgressBar={true} newestOnTop={true} closeOnClick={true} />
      </ToastProvider>
    </AuthProvider>
    </ErrorBoundary>
  );
}

export default App;
