pipeline {
    agent any

    tools {
        nodejs 'NodeJS-22'
    }

    options {
        timestamps()
        disableConcurrentBuilds()
        skipDefaultCheckout(true)
    }

    environment {
        PROJECT_NAME = 'Enterprise Operations Platform'
        DEPLOY_HOST = '192.168.64.2'
        DEPLOY_USER = 'eopadmin1'
    }

    stages {
        stage('Checkout') {
            steps {
                echo "Checking out ${PROJECT_NAME}"
                checkout scm
            }
        }

        stage('Validate Project') {
            steps {
                sh '''
                    set -eu
                    test -f frontend/package.json
                    test -f frontend/package-lock.json
                    test -f backend/package.json
                    test -f backend/package-lock.json
                    test -f ansible.cfg
                    echo "Project structure validation passed."
                    node --version
                    npm --version
                '''
            }
        }

        stage('Build Frontend') {
            steps {
                dir('frontend') {
                    sh '''
                        set -eu
                        npm ci
                        NEXT_PUBLIC_API_URL=http:"//192.168.64.2:3001" npm run build
                    '''
                }
            }
        }

        stage('Validate Backend') {
            steps {
                dir('backend') {
                    sh '''
                        set -eu
                        npm ci
                        node --check src/server.js
                        echo "Backend syntax validation passed."
                    '''
                }
            }
        }

        stage('Deploy to Ubuntu') {
            steps {
                sshagent(credentials: ['eop-ubuntu-deploy']) {
                    sh '''
                        set -eu

                        ssh -o BatchMode=yes \
                            -o StrictHostKeyChecking=yes \
                            "$DEPLOY_USER@$DEPLOY_HOST" 'bash -s' <<'REMOTE'

set -eu

echo "===== UPDATING APPLICATION CODE ====="
cd /opt/eop/app
git fetch origin main
git reset --hard origin/main

echo "===== DEPLOYING BACKEND ====="
cd /opt/eop/app/backend
npm ci --omit=dev
sudo systemctl restart eop-backend

echo "===== BUILDING FRONTEND ====="
cd /opt/eop/app/frontend
npm ci
NEXT_PUBLIC_API_URL=http:"//192.168.64.2:3001" npm run build
npm prune --omit=dev

echo "===== RESTARTING FRONTEND ====="
sudo systemctl restart eop-frontend

sleep 5

echo "===== VERIFYING BACKEND ====="
curl -fsS http:"//127.0.0.1:3001/api/health"
echo

echo "===== VERIFYING FRONTEND ====="
curl -fsSI http:"//127.0.0.1:3000"
echo

echo "===== DEPLOYMENT SUCCESSFUL ====="

REMOTE
                    '''
                }
            }
        }
    }

    post {
        success {
            echo 'EOP CI/CD pipeline completed successfully!'
        }
        failure {
            echo 'EOP pipeline failed. Review the stage logs.'
        }
        always {
            echo 'EOP pipeline execution finished.'
        }
    }
}
