import React, { useState, useEffect } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import catalogApi from '../../services/resourcesApi';
import { useAuth } from '../../context/AuthContext';
import { CatalogViewToggle } from './ResourcesToolbar';
import ResourcesTab from './ResourcesTab';
import ActivitiesTab from './ActivitiesTab';

/**
 * Project-Level Catalog Component
 * Direct, fast, zero redundant banner cards.
 */
export default function ProjectCatalog({
    projectId: propProjectId,
    project: propProject,
    canWrite: propCanWrite,
    setExtraBreadcrumbs
}) {
    const { isAdmin, hasPermission } = useAuth();
    const canWrite = typeof propCanWrite === 'boolean' ? propCanWrite : (isAdmin || hasPermission('resources', 2));
    const { id: paramId } = useParams();
    const [searchParams] = useSearchParams();
    const resolvedProjectId = Number(propProjectId || propProject?.id || paramId);

    const [activeTab, setActiveTab] = useState(searchParams.get('act') ? 'activities' : 'resources');
    const [units, setUnits] = useState([]);
    const [projectName, setProjectName] = useState(propProject?.name || `Project #${resolvedProjectId}`);

    // Load Units once
    useEffect(() => {
        let active = true;
        const loadUnits = async () => {
            try {
                const data = await catalogApi.listUnits();
                if (active) setUnits(data || []);
            } catch (_) {}
        };
        loadUnits();
        return () => { active = false; };
    }, []);

    // Load Project details if not passed as prop
    useEffect(() => {
        if (propProject?.name) {
            setProjectName(propProject.name);
            return;
        }

        if (!resolvedProjectId) return;

        let active = true;
        const fetchProject = async () => {
            try {
                const list = await catalogApi.listProjects();
                const found = list.find(p => Number(p.id) === resolvedProjectId);
                if (active && found) {
                    setProjectName(found.name);
                }
            } catch (_) {}
        };
        fetchProject();
        return () => { active = false; };
    }, [resolvedProjectId, propProject]);

    const viewToggle = (
        <CatalogViewToggle
            activeTab={activeTab}
            onSelectTab={setActiveTab}
            tabs={[
                { id: 'resources', label: 'Resources & Rates' },
                { id: 'activities', label: 'Activities & Norms' }
            ]}
        />
    );

    return (
        <div className="flex-1 min-h-0 flex flex-col h-full bg-white dark:bg-[#0d1117] overflow-hidden">
            <div
                className="flex-1 min-h-0 flex flex-col"
                style={{ display: activeTab === 'resources' ? 'flex' : 'none' }}
            >
                <ResourcesTab
                    scope="project"
                    projectId={resolvedProjectId}
                    projectName={projectName}
                    units={units}
                    canWrite={canWrite}
                    setExtraBreadcrumbs={setExtraBreadcrumbs}
                    viewToggle={viewToggle}
                />
            </div>

            <div
                className="flex-1 min-h-0 flex flex-col"
                style={{ display: activeTab === 'activities' ? 'flex' : 'none' }}
            >
                <ActivitiesTab
                    scope="project"
                    projectId={resolvedProjectId}
                    projectName={projectName}
                    units={units}
                    canWrite={canWrite}
                    setExtraBreadcrumbs={setExtraBreadcrumbs}
                    viewToggle={viewToggle}
                />
            </div>
        </div>
    );
}
