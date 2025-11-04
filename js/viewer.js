/**
 * Reef Structural Complexity Viewer
 * Three.js PLY model viewer with metrics integration
 * 
 * ARCHITECTURE: Uses a single WebGL renderer with canvas snapshots
 * to avoid WebGL context limits (browsers typically allow 8-16 contexts max)
 */

class ReefViewer {
    constructor() {
        this.models = {};
        this.metrics = {};
        this.loadedMeshes = new Map();
        this.sparklineCharts = new Map();
        this.siteMetricCharts = new Map(); // key: `${site}:${metricKey}` -> Chart
        this.currentlyRendering = 0;
        this.maxConcurrentRenders = 1;

        // Modal state
        this.modalViewer = null;
        this.currentModalModel = null;

        // UI state
        this.showPublished = true;

        this.init();
    }

    /**
     * Initialize the viewer
     */
    async init() {
        console.log('🧜‍♀️ Initializing Reef Viewer...');

        try {
            // Load metrics data
            await this.loadMetrics();

            // Create model grid
            this.createModelGrid();

            // Render per-site charts (small multiples per metric)
            this.renderSiteCharts();

            // Setup modal functionality
            this.setupModal();

            // Setup global published overlay toggle
            const toggle = document.getElementById('toggle-published');
            if (toggle) {
                this.showPublished = !!toggle.checked;
                toggle.addEventListener('change', () => {
                    this.showPublished = !!toggle.checked;
                    // Update visibility across all charts
                    this.siteMetricCharts.forEach((chart) => {
                        const publishedIdx = chart.data.datasets.findIndex(ds => ds && ds._isPublished);
                        if (publishedIdx >= 0) {
                            chart.data.datasets[publishedIdx].hidden = !this.showPublished;
                            chart.update('none');
                        }
                    });
                });
            }

            console.log('✅ Reef Viewer initialized successfully');
        } catch (error) {
            console.error('❌ Failed to initialize viewer:', error);
        }
    }

    /**
     * Load metrics data from JSON file
     */
    async loadMetrics() {
        try {
            const response = await fetch('data/metrics.json');
            if (response.ok) {
                this.metrics = await response.json();
                console.log('✅ Metrics loaded:', Object.keys(this.metrics).length, 'models');
            } else {
                console.warn('⚠️ Metrics file not found, using placeholder data');
                this.metrics = {};
            }
        } catch (error) {
            console.warn('⚠️ Failed to load metrics:', error);
            this.metrics = {};
        }
    }

    /**
     * Create the model grid layout
     */
    createModelGrid() {
        const grid = document.getElementById('models-grid');

        // Define sites and years
        const sites = ['C1', 'C2', 'C3', 'C4', 'C5', 'Kza', 'NR1'];
        const years = ['2019', '2020', '2022'];

        // Create header row for year columns
        const headerRow = document.createElement('div');
        headerRow.className = 'grid-header';
        headerRow.innerHTML = [
            '<div class="grid-header-label">Site</div>',
            ...years.map(year => `<div class="grid-header-year">${year}</div>`)
        ].join('');
        grid.appendChild(headerRow);

        // Create rows per site with cards for each year
        sites.forEach(site => {
            const siteRow = document.createElement('div');
            siteRow.className = 'site-row';
            siteRow.dataset.site = site;

            const siteLabel = document.createElement('div');
            siteLabel.className = 'site-label';
            siteLabel.textContent = site;
            siteRow.appendChild(siteLabel);

            years.forEach(year => {
                const modelName = this.getModelName(site, year);
                const card = this.createModelCard(site, year, modelName);
                siteRow.appendChild(card);
            });

            grid.appendChild(siteRow);

            // Add a row-level chart container for this site (small multiples)
            const chartRow = document.createElement('div');
            chartRow.className = 'site-row site-chart-row';
            chartRow.innerHTML = `
                <div></div>
                <div class="site-chart" style="grid-column: 2 / span 3; background: rgba(255,255,255,0.9); border-radius: 10px; box-shadow: 0 2px 12px rgba(0,0,0,0.08); padding: 0.5rem 0.75rem;">
                    <div class="small-multiples">
                        <div class="mini-chart"><canvas id="site-chart-${site}-alpha"></canvas></div>
                        <div class="mini-chart"><canvas id="site-chart-${site}-box"></canvas></div>
                        <div class="mini-chart"><canvas id="site-chart-${site}-cube"></canvas></div>
                        <div class="mini-chart"><canvas id="site-chart-${site}-walk"></canvas></div>
                    </div>
                </div>
            `;
            grid.appendChild(chartRow);
        });
    }

    /**
     * Render a single comparison chart per site across years with 4 metrics
     */
    renderSiteCharts() {
        if (typeof Chart === 'undefined' || !this.metrics || Object.keys(this.metrics).length === 0) {
            return;
        }

        const years = ['2019', '2020', '2022'];
        const sites = ['C1', 'C2', 'C3', 'C4', 'C5', 'Kza', 'NR1'];

        const cfgs = [
            {
                id: 'alpha', key: 'alphashapes_fractal_dimension', pubKey: 'alphashapes_fractal_dimension_published',
                labelOur: 'Alpha FD', labelPub: 'Alpha FD (published)', color: '#1abc9c', y: { min: 2.05, max: 2.35 }, decimals: 3
            },
            {
                id: 'box', key: 'boxcounting_fractal_dimension', pubKey: 'boxcounting_fractal_dimension_published',
                labelOur: 'Box FD', labelPub: 'Cube FD (published)', color: '#3498db', y: { min: 2.05, max: 2.35 }, decimals: 3
            },
            {
                id: 'cube', key: 'cubecounting_fractal_dimension', pubKey: null,
                labelOur: 'Cube FD', labelPub: '', color: '#9b59b6', y: { min: 0.9, max: 1.7 }, decimals: 3
            },
            {
                id: 'walk', key: 'randomwalks_tortuosity_slope', pubKey: null,
                labelOur: 'Walk Ratio', labelPub: '', color: '#e67e22', y: { min: 0.14, max: 0.20 }, decimals: 3
            }
        ];

        const tooltipDiff = (items, datasets) => {
            if (!items || items.length === 0) return '';
            const idx = items[0].dataIndex;
            const our = datasets.find(ds => !ds._isPublished);
            const pub = datasets.find(ds => ds._isPublished);
            if (!our || !pub) return '';
            const a = Number(our.data[idx]);
            const b = Number(pub.data[idx]);
            if (!isFinite(a) || !isFinite(b)) return '';
            const d = a - b;
            const pct = b !== 0 ? (d / b) * 100 : NaN;
            const pctTxt = isFinite(pct) ? pct.toFixed(1) + '%' : 'n/a';
            return `Δ: ${d.toFixed(3)} (${pctTxt})`;
        };

        sites.forEach(site => {
            const series = years.map(y => this.metrics[this.getModelName(site, y)] || null);
            if (series.every(entry => entry === null)) return;

            cfgs.forEach(cfg => {
                const canvas = document.getElementById(`site-chart-${site}-${cfg.id}`);
                if (!canvas) return;

                const ourValues = series.map(entry => (entry && entry[cfg.key] !== undefined) ? entry[cfg.key] : null);
                const pubValues = cfg.pubKey ? series.map(entry => (entry && entry[cfg.pubKey] !== undefined) ? entry[cfg.pubKey] : null) : null;

                const datasets = [
                    {
                        label: cfg.labelOur,
                        data: ourValues,
                        borderColor: cfg.color,
                        backgroundColor: cfg.color,
                        fill: false,
                        spanGaps: false,
                        tension: 0.3,
                        pointRadius: 3,
                        pointHoverRadius: 5,
                        borderWidth: 2,
                        _isPublished: false
                    }
                ];
                if (pubValues) {
                    datasets.push({
                        label: cfg.labelPub,
                        data: pubValues,
                        borderColor: '#7f8c8d',
                        backgroundColor: '#7f8c8d',
                        fill: false,
                        spanGaps: false,
                        tension: 0.3,
                        pointRadius: 3,
                        pointHoverRadius: 4,
                        borderWidth: 2,
                        borderDash: [6, 4],
                        hidden: !this.showPublished,
                        _isPublished: true
                    });
                }

                const ctx = canvas.getContext('2d');
                const chart = new Chart(ctx, {
                    type: 'line',
                    data: { labels: years, datasets },
                    options: {
                        responsive: true,
                        maintainAspectRatio: false,
                        animation: false,
                        plugins: {
                            legend: { display: true, position: 'bottom' },
                            tooltip: {
                                callbacks: {
                                    footer: (items) => tooltipDiff(items, datasets)
                                }
                            }
                        },
                        scales: {
                            x: { display: true },
                            y: {
                                display: true,
                                suggestedMin: cfg.y.min,
                                suggestedMax: cfg.y.max
                            }
                        },
                        elements: { line: { borderWidth: 2 }, point: { hoverBorderWidth: 2 } }
                    }
                });

                this.siteMetricCharts.set(`${site}:${cfg.key}`, chart);
            });
        });
    }

    /**
     * Get model filename from site and year
     */
    getModelName(site, year) {
        // Handle special naming patterns
        const nameMap = {
            'C1': { '2019': 'C12019', '2020': 'C12020', '2022': 'C1_2022_registered' },
            'C2': { '2019': 'C22019', '2020': 'C22020', '2022': 'C2_2022_registered' },
            'C3': { '2019': 'C32019', '2020': 'C32020', '2022': 'C3_2022_registered' },
            'C4': { '2019': 'C42019', '2020': 'C42020', '2022': 'C4_2022_registered' },
            'C5': { '2019': 'C52019', '2020': 'C52020', '2022': 'C5_2022' },
            'Kza': { '2019': 'Kza5m2019', '2020': 'Kza5m2020', '2022': 'Kza22_registered' },
            'NR1': { '2019': 'NR12019Reg', '2020': 'NR12020Reg', '2022': 'NR12022_registered' }
        };

        return nameMap[site]?.[year] || `${site}${year}`;
    }

    /**
     * Create a model card element
     */
    createModelCard(site, year, modelName) {
        const card = document.createElement('div');
        card.className = 'model-card';
        card.dataset.modelName = modelName;
        card.dataset.site = site;
        card.dataset.year = year;

        card.innerHTML = `
            <div class="model-header">
                <h3>${year}</h3>
                <div class="site-tag">${site}</div>
            </div>
            <div class="thumbnail" style="width:100%;height:250px;display:block;background:#f8f9fa;border-bottom:1px solid #e9ecef;overflow:hidden">
                <img src="thumbnails/${modelName}.jpg" alt="${site} ${year} thumbnail" loading="lazy" style="width:100%;height:100%;object-fit:cover;display:block" onerror="this.onerror=null;this.src='thumbnails/${modelName}.png'">
            </div>
            <div class="metrics" id="metrics-${modelName}">
                ${this.getMetricsHtml(modelName)}
            </div>
        `;

        // Add click handler to open modal
        card.addEventListener('click', () => this.openModal(modelName, site, year));

        return card;
    }

    /**
     * Get metrics HTML for a model
     */
    getMetricsHtml(modelName) {
        const modelMetrics = this.metrics[modelName];

        if (!modelMetrics) {
            return `
                <div class="metric-item">
                    <span class="metric-label">Status</span>
                    <span class="metric-value computing">Computing...</span>
                </div>
            `;
        }

        return `
            <div class="metric-item">
                <span class="metric-label">Alpha FD</span>
                <span class="metric-value">${modelMetrics.alphashapes_fractal_dimension?.toFixed(3) || 'N/A'}</span>
            </div>
            <div class="metric-item">
                <span class="metric-label">Box FD</span>
                <span class="metric-value">${modelMetrics.boxcounting_fractal_dimension?.toFixed(3) || 'N/A'}</span>
            </div>
            <div class="metric-item">
                <span class="metric-label">Cube FD</span>
                <span class="metric-value">${modelMetrics.cubecounting_fractal_dimension?.toFixed(3) || 'N/A'}</span>
            </div>
            <div class="metric-item">
                <span class="metric-label">Walk Ratio</span>
                <span class="metric-value">${modelMetrics.randomwalks_tortuosity_slope?.toFixed(3) || 'N/A'}</span>
            </div>
        `;
    }

    /**
     * Setup a single shared renderer
     */
    setupSharedRenderer() {
        // Create off-screen renderer
        this.renderer = new THREE.WebGLRenderer({ 
            antialias: true,
            preserveDrawingBuffer: true
        });
        this.renderer.setSize(300, 250);
        this.renderer.setClearColor(0xf8f9fa);

        // Create camera
        this.camera = new THREE.PerspectiveCamera(75, 300/250, 0.1, 1000);
        this.camera.position.set(2, 2, 2);

        console.log('✅ Shared renderer created');
    }

    /**
     * Load all models sequentially
     */
    async loadAllModels() {
        const modelCards = document.querySelectorAll('.model-card');
        const plyLoader = new THREE.PLYLoader();
        const gltfLoader = new THREE.GLTFLoader();
        const dracoLoaderThumbs = new THREE.DRACOLoader();
        dracoLoaderThumbs.setDecoderPath('https://unpkg.com/three@0.128.0/examples/js/libs/draco/');
        gltfLoader.setDRACOLoader(dracoLoaderThumbs);

        for (const card of modelCards) {
            const modelName = card.dataset.modelName;
            const glbPath = `models_glb/${modelName}.glb`;

            try {
                await this.loadAndRenderModelGLB(gltfLoader, modelName, glbPath);
            } catch (glbErr) {
                console.error(`❌ Failed to load GLB thumbnail for ${modelName}:`, glbErr);
                this.showError(modelName, 'GLB missing for thumbnail');
            }
        }
    }

    /**
     * Load and render a single model to a canvas
     */
    loadAndRenderModel(loader, modelName, modelPath) {
        return new Promise((resolve, reject) => {
            loader.load(
                modelPath,
                (geometry) => {
                    try {
                        // Create scene
                        const scene = new THREE.Scene();
                        scene.background = new THREE.Color(0xf8f9fa);

                        // Add lighting
                        const ambientLight = new THREE.AmbientLight(0x404040, 0.6);
                        scene.add(ambientLight);

                        const directionalLight1 = new THREE.DirectionalLight(0xffffff, 0.5);
                        directionalLight1.position.set(1, 1, 1);
                        scene.add(directionalLight1);

                        const directionalLight2 = new THREE.DirectionalLight(0xffffff, 0.3);
                        directionalLight2.position.set(-1, -1, -1);
                        scene.add(directionalLight2);

                        // Create mesh with vertex colors if available
                        let material;
                        if (geometry.attributes.color) {
                            material = new THREE.MeshLambertMaterial({
                                vertexColors: true,
                                side: THREE.DoubleSide
                            });
                        } else {
                            material = new THREE.MeshLambertMaterial({
                                color: 0xff8844,
                                side: THREE.DoubleSide
                            });
                        }

                        const mesh = new THREE.Mesh(geometry, material);

                        // Center and scale the mesh
                        geometry.computeBoundingBox();
                        const center = geometry.boundingBox.getCenter(new THREE.Vector3());
                        mesh.position.sub(center);

                        const size = geometry.boundingBox.getSize(new THREE.Vector3());
                        const maxDim = Math.max(size.x, size.y, size.z);
                        const scale = 1.8 / maxDim;
                        mesh.scale.setScalar(scale);

                        scene.add(mesh);

                        // Render to canvas
                        this.camera.lookAt(0, 0, 0);
                        this.renderer.render(scene, this.camera);

                        // Get the viewer element
                        const viewerElement = document.getElementById(`viewer-${modelName}`);
                        
                        // Create canvas and copy rendered image
                        const canvas = document.createElement('canvas');
                        canvas.width = 300;
                        canvas.height = 250;
                        const ctx = canvas.getContext('2d');
                        ctx.drawImage(this.renderer.domElement, 0, 0);

                        // Replace loading message with canvas
                        viewerElement.innerHTML = '';
                        viewerElement.appendChild(canvas);

                        console.log(`✅ Rendered model: ${modelName}`);
                        resolve();
                    } catch (error) {
                        reject(error);
                    }
                },
                undefined,
                reject
            );
        });
    }

    /**
     * Load and render a GLB model to a canvas (thumbnail)
     */
    loadAndRenderModelGLB(gltfLoader, modelName, modelPath) {
        return new Promise((resolve, reject) => {
            gltfLoader.load(
                modelPath,
                (gltf) => {
                    try {
                        const object3d = gltf.scene || gltf.scenes?.[0];
                        if (!object3d) return reject(new Error('GLB has no scene'));

                        // Create scene and lights
                        const scene = new THREE.Scene();
                        scene.background = new THREE.Color(0xf8f9fa);

                        const ambientLight = new THREE.AmbientLight(0x404040, 0.6);
                        scene.add(ambientLight);
                        const directionalLight1 = new THREE.DirectionalLight(0xffffff, 0.5);
                        directionalLight1.position.set(1, 1, 1);
                        scene.add(directionalLight1);
                        const directionalLight2 = new THREE.DirectionalLight(0xffffff, 0.3);
                        directionalLight2.position.set(-1, -1, -1);
                        scene.add(directionalLight2);

                        // Center and scale
                        const box = new THREE.Box3().setFromObject(object3d);
                        const size = new THREE.Vector3();
                        box.getSize(size);
                        const center = new THREE.Vector3();
                        box.getCenter(center);
                        object3d.position.sub(center);
                        const maxDim = Math.max(size.x, size.y, size.z);
                        const scale = 1.8 / maxDim;
                        object3d.scale.setScalar(scale);
                        scene.add(object3d);

                        // Render to canvas
                        this.camera.lookAt(0, 0, 0);
                        this.renderer.render(scene, this.camera);

                        const viewerElement = document.getElementById(`viewer-${modelName}`);
                        const canvas = document.createElement('canvas');
                        canvas.width = 300;
                        canvas.height = 250;
                        const ctx = canvas.getContext('2d');
                        ctx.drawImage(this.renderer.domElement, 0, 0);
                        viewerElement.innerHTML = '';
                        viewerElement.appendChild(canvas);

                        console.log(`✅ Rendered GLB thumbnail: ${modelName}`);
                        resolve();
                    } catch (err) {
                        reject(err);
                    }
                },
                undefined,
                reject
            );
        });
    }

    /**
     * Show error message in viewer
     */
    showError(modelName, message) {
        const viewerElement = document.getElementById(`viewer-${modelName}`);
        if (viewerElement) {
            viewerElement.innerHTML = `
                <div class="loading" style="color: #dc3545;">
                    ${message}
                </div>
            `;
        }
    }

    /**
     * Setup modal functionality
     */
    setupModal() {
        const modal = document.getElementById('modal-viewer');
        const closeBtn = document.getElementById('close-modal');

        // Close modal events
        closeBtn.addEventListener('click', () => this.closeModal());
        modal.addEventListener('click', (e) => {
            if (e.target === modal) {
                this.closeModal();
            }
        });

        // ESC key to close
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && !modal.classList.contains('hidden')) {
                this.closeModal();
            }
        });

        console.log('✅ Modal setup complete');
    }

    /**
     * Open modal with interactive viewer
     */
    async openModal(modelName, site, year) {
        const modal = document.getElementById('modal-viewer');
        const title = document.getElementById('modal-title');
        const container = document.getElementById('modal-3d-container');
        const metricsContainer = document.getElementById('modal-metrics');

        // Update title
        title.textContent = `${site} ${year}`;

        // Update metrics
        metricsContainer.innerHTML = this.getDetailedMetricsHtml(modelName);

        // Show loading
        container.innerHTML = '<div class="modal-loading">Loading 3D model...</div>';
        modal.classList.remove('hidden');

        // Create interactive viewer
        this.currentModalModel = modelName;
        await this.createInteractiveViewer(modelName);
    }

    /**
     * Close modal
     */
    closeModal() {
        const modal = document.getElementById('modal-viewer');

        // Clean up interactive viewer
        if (this.modalViewer) {
            this.modalViewer.dispose();
            this.modalViewer = null;
        }

        modal.classList.add('hidden');
        this.currentModalModel = null;
    }

    /**
     * Create interactive Three.js viewer in modal
     */
    async createInteractiveViewer(modelName) {
        const container = document.getElementById('modal-3d-container');

        // Clear container
        container.innerHTML = '';

        // Create scene, camera, renderer
        const scene = new THREE.Scene();
        scene.background = new THREE.Color(0xf8f9fa);

        // Derive robust initial dimensions (mobile may report 0 height before layout)
        const initialWidth = container.clientWidth || container.offsetWidth || Math.max(300, Math.min(window.innerWidth - 32, 1024));
        const initialHeight = container.clientHeight || Math.round(window.innerHeight * 0.7);

        const camera = new THREE.PerspectiveCamera(75, initialWidth / initialHeight, 0.1, 1000);
        camera.position.set(2, 2, 2);

        const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(initialWidth, initialHeight);
        container.appendChild(renderer.domElement);
        // Ensure correct color space for PBR baseColor textures
        if (THREE.sRGBEncoding) {
            renderer.outputEncoding = THREE.sRGBEncoding;
        }

        // Add lighting
        const ambientLight = new THREE.AmbientLight(0x404040, 0.6);
        scene.add(ambientLight);

        const directionalLight1 = new THREE.DirectionalLight(0xffffff, 0.8);
        directionalLight1.position.set(1, 1, 1);
        scene.add(directionalLight1);

        const directionalLight2 = new THREE.DirectionalLight(0xffffff, 0.4);
        directionalLight2.position.set(-1, -1, -1);
        scene.add(directionalLight2);

        // Add OrbitControls
        const controls = new THREE.OrbitControls(camera, renderer.domElement);
        controls.enableDamping = true;
        controls.dampingFactor = 0.05;
        controls.enableZoom = true;
        controls.enablePan = true;

        // Try to load GLB first (with UVs/vertex colors), then fallback to PLY simplified
        const glbPath = `models_glb/${modelName}.glb`;
        const gltfLoader = new THREE.GLTFLoader();

        // Enable Draco mesh compression decoding (required; all GLBs use Draco)
        const dracoLoader = new THREE.DRACOLoader();
        dracoLoader.setDecoderPath('https://unpkg.com/three@0.128.0/examples/js/libs/draco/');
        gltfLoader.setDRACOLoader(dracoLoader);

        gltfLoader.load(
            glbPath,
            (gltf) => {
                const object3d = gltf.scene || gltf.scenes?.[0];
                if (!object3d) {
                    console.warn('GLB loaded but no scene found, falling back to PLY');
                    return this.loadPlyFallback(scene, camera, renderer, controls, container, modelName);
                }

                // Make sure any baseColor textures are treated as sRGB
                object3d.traverse((node) => {
                    if (node.isMesh && node.material) {
                        const mat = node.material;
                        if (mat.map && THREE.sRGBEncoding) {
                            mat.map.encoding = THREE.sRGBEncoding;
                            mat.needsUpdate = true;
                        }
                        // Avoid backface culling showing black for thin shells
                        mat.side = THREE.DoubleSide;
                    }
                });

                // Center and scale object
                const box = new THREE.Box3().setFromObject(object3d);
                const size = new THREE.Vector3();
                box.getSize(size);
                const center = new THREE.Vector3();
                box.getCenter(center);
                object3d.position.sub(center);
                const maxDim = Math.max(size.x, size.y, size.z);
                const scale = 1.5 / maxDim;
                object3d.scale.setScalar(scale);

                scene.add(object3d);
                console.log(`✅ Loaded GLB model: ${glbPath}`);
            },
            undefined,
            () => {
                container.innerHTML = '<div class="modal-loading" style="color: #dc3545;">Failed to load GLB model</div>';
            }
        );

        // Animation loop
        const animate = () => {
            requestAnimationFrame(animate);
            controls.update();
            renderer.render(scene, camera);
        };
        animate();

        // Enable auto-rotation until the user interacts
        controls.autoRotate = true;
        controls.autoRotateSpeed = 0.5;
        renderer.domElement.addEventListener('pointerdown', () => {
            controls.autoRotate = false;
        }, { once: true });

        // Handle resize
        const handleResize = () => {
            const width = container.clientWidth || container.offsetWidth || Math.max(300, Math.min(window.innerWidth - 32, 1024));
            const height = container.clientHeight || Math.round(window.innerHeight * 0.7);
            camera.aspect = width / Math.max(1, height);
            camera.updateProjectionMatrix();
            renderer.setSize(width, height);
        };

        window.addEventListener('resize', handleResize);

        // Store reference for cleanup
        this.modalViewer = {
            scene,
            camera,
            renderer,
            controls,
            dispose: () => {
                window.removeEventListener('resize', handleResize);
                renderer.dispose();
                container.innerHTML = '';
            }
        };
    }

    /**
     * Load PLY simplified model as a fallback
     */
    loadPlyFallback(scene, camera, renderer, controls, container, modelName) {
        const modelPath = `models/${modelName}_simplified.ply`;
        const loader = new THREE.PLYLoader();

        loader.load(
            modelPath,
            (geometry) => {
                // Create mesh with vertex colors if available
                let material;
                if (geometry.attributes.color) {
                    material = new THREE.MeshLambertMaterial({
                        vertexColors: true,
                        side: THREE.DoubleSide
                    });
                } else {
                    material = new THREE.MeshLambertMaterial({
                        color: 0x4a90e2,
                        side: THREE.DoubleSide
                    });
                }

                const mesh = new THREE.Mesh(geometry, material);

                // Center and scale
                geometry.computeBoundingBox();
                const bbox = geometry.boundingBox;
                const center = bbox.getCenter(new THREE.Vector3());
                mesh.position.sub(center);
                const size = bbox.getSize(new THREE.Vector3());
                const maxDim = Math.max(size.x, size.y, size.z);
                const scale = 1.5 / maxDim;
                mesh.scale.setScalar(scale);

                scene.add(mesh);
                console.log(`✅ Loaded PLY fallback model: ${modelName}`);
            },
            undefined,
            (error) => {
                console.error(`❌ Failed to load PLY fallback for ${modelName}:`, error);
                container.innerHTML = '<div class="modal-loading" style="color: #dc3545;">Failed to load 3D model</div>';
            }
        );
    }

    /**
     * Get detailed metrics HTML for modal
     */
    getDetailedMetricsHtml(modelName) {
        const modelMetrics = this.metrics[modelName];

        if (!modelMetrics) {
            return `
                <div class="metric-item">
                    <span class="metric-label">Status</span>
                    <span class="metric-value computing">Metrics not yet computed</span>
                </div>
            `;
        }

        return `
            <div class="metric-item">
                <span class="metric-label">AlphaShapes Fractal Dimension</span>
                <span class="metric-value">${modelMetrics.alphashapes_fractal_dimension?.toFixed(4) || 'N/A'}</span>
            </div>
            <div class="metric-item">
                <span class="metric-label">Box Counting Fractal Dimension</span>
                <span class="metric-value">${modelMetrics.boxcounting_fractal_dimension?.toFixed(4) || 'N/A'}</span>
            </div>
            <div class="metric-item">
                <span class="metric-label">Cube Counting Fractal Dimension</span>
                <span class="metric-value">${modelMetrics.cubecounting_fractal_dimension?.toFixed(4) || 'N/A'}</span>
            </div>
            <div class="metric-item">
                <span class="metric-label">Random Walk Tortuosity</span>
                <span class="metric-value">${modelMetrics.randomwalks_tortuosity_slope?.toFixed(4) || 'N/A'}</span>
            </div>
            <div class="metric-item">
                <span class="metric-label">Vector Dispersion (1/k)</span>
                <span class="metric-value">${modelMetrics.alphashapes_vector_dispersion_1_over_k?.toFixed(4) || 'N/A'}</span>
            </div>
            <div class="metric-item">
                <span class="metric-label">Mesh Vertices</span>
                <span class="metric-value">${modelMetrics.alphashapes_num_vertices?.toLocaleString() || 'N/A'}</span>
            </div>
            <div class="metric-item">
                <span class="metric-label">Mesh Triangles</span>
                <span class="metric-value">${modelMetrics.alphashapes_num_triangles?.toLocaleString() || 'N/A'}</span>
            </div>
            <div class="metric-item">
                <span class="metric-label">Surface Area (m²)</span>
                <span class="metric-value">${(typeof modelMetrics.surface_area_m2 === 'number' && isFinite(modelMetrics.surface_area_m2)) ? modelMetrics.surface_area_m2.toFixed(2) : 'N/A'}</span>
            </div>
            <div class="metric-item">
                <span class="metric-label">Volume (m³)</span>
                <span class="metric-value">${(typeof modelMetrics.volume_m3 === 'number' && isFinite(modelMetrics.volume_m3)) ? modelMetrics.volume_m3.toFixed(3) : 'N/A (open mesh)'}</span>
            </div>
            <div class="metric-item">
                <span class="metric-label">Watertight</span>
                <span class="metric-value">${modelMetrics.is_watertight === true ? 'Yes' : 'No'}</span>
            </div>
        `;
    }

    // Texture panel removed per UX decision; no texture loading in modal
}

// Initialize when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
    window.reefViewer = new ReefViewer();
});