import express from 'express';
import multer from 'multer';
import projectController from './core/projectController.js';
import summaryRoutes from './summary/summaryRoutes.js';
import agendaRoutes from './agenda/agendaRoutes.js';
import momRoutes from './mom/momRoutes.js';
import meetingRoutes from './meetings/meetingRoutes.js';
import projectInstanceRoutes from './instances/projectInstanceRoutes.js';
import tasksRoutes from './tasks/tasksRoutes.js';
import drawingsRoutes from './drawings/drawingsRoutes.js';
import qualityRoutes from './quality/qualityRoutes.js';
import projectResourceRoutes from './resources/projectResourceRoutes.js';
import partyMasterController from '../parties/partyController.js';
import { authenticateJWT, restrictTo, requireProjectPermission, requireProjectAssignment } from '../../middleware/auth.js';

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage() });

// Authentication required for all project routes
router.use(authenticateJWT);

// Projects CRUD (Only Admin can create/edit projects globally)
router.post('/', restrictTo('admin'), projectController.createProject);
router.put('/:id', restrictTo('admin'), projectController.updateProject);
router.post('/:id/logo', restrictTo('admin'), upload.single('logo'), projectController.uploadProjectLogo);


// Everyone can list projects (but viewing details requires assignment/admin bypass)
router.get('/', projectController.listProjects);
router.get('/:id', requireProjectAssignment, projectController.getProject);

// Project Member Management
router.get('/:id/members', requireProjectAssignment, projectController.getProjectMembers);
router.post('/:id/members', restrictTo('admin'), projectController.assignProjectMember);
router.delete('/:id/members/:user_id', restrictTo('admin'), projectController.removeProjectMember);

// Project Parties (backed by parties module)
router.get('/:id/parties', requireProjectPermission('parties'), partyMasterController.listProjectParties);
router.get('/:id/parties/available', requireProjectPermission('parties'), partyMasterController.listAvailableProjectParties);
router.post('/:id/parties', requireProjectPermission('parties'), partyMasterController.addProjectParties);
router.delete('/:id/parties', requireProjectPermission('parties'), partyMasterController.removeProjectParties);
router.put('/:id/parties/sync', requireProjectPermission('parties'), partyMasterController.syncProjectParties);
router.post('/:id/parties/sync', requireProjectPermission('parties'), partyMasterController.syncProjectParties);
router.post('/:id/parties/persons', requireProjectPermission('parties'), partyMasterController.addProjectPartyPerson);
router.post('/:id/parties/persons/bulk', requireProjectPermission('parties'), partyMasterController.bulkAddProjectPartyPersons);
router.put('/:id/parties/persons/:personId', requireProjectPermission('parties'), partyMasterController.updateProjectPartyPerson);
router.delete('/:id/parties/persons/:personId', requireProjectPermission('parties'), partyMasterController.deleteProjectPartyPerson);

// Scope-aware contacts: project dropdown data from Master CRM.
router.get('/:id/available-contacts', requireProjectPermission('parties'), partyMasterController.listAvailableContacts);

// Project Summary (sub-resource under each project)
router.use('/:id/summary', requireProjectPermission('summary'), summaryRoutes);

// Project Agendas (sub-resource under each project)
router.use('/:id/agendas', requireProjectPermission('agenda'), agendaRoutes);

// Project Minutes of Meeting (sub-resource under each project)
router.use('/:id/moms', requireProjectPermission('mom'), momRoutes);

// Project Meetings (Unified Agenda & MoM sub-resource)
router.use('/:id/meetings', meetingRoutes);

// Project Organization Chart (backed by parties module)
router.get('/:id/org', requireProjectPermission('org'), partyMasterController.getOrgChart);

// Project Document Instances
router.use('/:id/instances', requireProjectPermission('instances'), projectInstanceRoutes);

// Project Tasks (sub-resource under each project)
router.use('/:id/tasks', requireProjectPermission('Tasks'), tasksRoutes);

// Project Drawings (sub-resource under each project)
router.use('/:id/drawings', requireProjectPermission('Drawings'), drawingsRoutes);

// Project Quality (sub-resource under each project)
router.use('/:id/quality', requireProjectPermission('Quality'), qualityRoutes);

// Project-scoped resource rates and imported item compositions.
router.use('/:id/resources', projectResourceRoutes);

export default router;
