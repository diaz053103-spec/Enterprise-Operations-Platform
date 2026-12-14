import groovy.json.JsonOutput

def reportEopEvent(String eventName, String stageName = '', String status = '', String details = '') {
    def payload = [
        event: eventName,
        buildNumber: env.BUILD_NUMBER ?: '0',
        buildUrl: env.BUILD_URL ?: '',
        branch: env.BRANCH_NAME ?: env.GIT_BRANCH ?: 'main',
        commitHash: env.GIT_COMMIT ?: '',
        triggeredBy: env.BUILD_USER_ID ?: 'Jenkins',
        stage: stageName,
        status: status,
        details: details
    ]

    def json = JsonOutput.toJson(payload)

    withEnv(["EOP_EVENT_JSON=${json}"]) {
        int result = sh(
            returnStatus: true,
            script: '''
                set +x
                curl --silent --show-error --fail --max-time 10 \
                    -X POST "http://192.168.64.2:3001/api/pipelines/events" \
                    -H "Authorization: Bearer $EOP_REPORT_TOKEN" \
                    -H "Content-Type: application/json" \
                    --data "$EOP_EVENT_JSON" >/dev/null
            '''
        )

        if (result != 0) {
            echo "WARNING: EOP reporting failed for event: ${eventName}. Build will continue."
        }
    }
}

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
        EOP_REPORT_TOKEN = credentials('eop-jenkins-report-token')
    }

    stages {
        stage('Checkout') {
            steps {
                script {
                    reportEopEvent('run_started', '', 'RUNNING', 'Jenkins build started')
                    reportEopEvent('stage_started', env.STAGE_NAME)
                }
                echo "Checking out ${PROJECT_NAME}"
                checkout scm
            }
            post {
                success {
                    script { reportEopEvent('stage_completed', env.STAGE_NAME, 'SUCCESS') }
                }
                failure {
                    script { reportEopEvent('stage_completed', env.STAGE_NAME, 'FAILED') }
                }
                aborted {
                    script { reportEopEvent('stage_completed', env.STAGE_NAME, 'SKIPPED') }
                }
            }
        }

        stage('Validate Project') {
            steps {
                script { reportEopEvent('stage_started', env.STAGE_NAME) }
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
            post {
                success {
                    script { reportEopEvent('stage_completed', env.STAGE_NAME, 'SUCCESS') }
                }
                failure {
                    script { reportEopEvent('stage_completed', env.STAGE_NAME, 'FAILED') }
                }
                aborted {
                    script { reportEopEvent('stage_completed', env.STAGE_NAME, 'SKIPPED') }
                }
            }
        }

        stage('Build Frontend') {
            steps {
                script { reportEopEvent('stage_started', env.STAGE_NAME) }
                dir('frontend') {
                    sh '''
                        set -eu
                        npm ci
                        NEXT_PUBLIC_API_URL=http://192.168.64.2:3001 npm run build
                    '''
                }
            }
            post {
                success {
                    script { reportEopEvent('stage_completed', env.STAGE_NAME, 'SUCCESS') }
                }
                failure {
                    script { reportEopEvent('stage_completed', env.STAGE_NAME, 'FAILED') }
                }
                aborted {
                    script { reportEopEvent('stage_completed', env.STAGE_NAME, 'SKIPPED') }
                }
            }
        }

        stage('Validate Backend') {
            steps {
                script { reportEopEvent('stage_started', env.STAGE_NAME) }
                dir('backend') {
                    sh '''
                        set -eu
                        npm ci
                        node --check src/server.js
                        echo "Backend syntax validation passed."
                    '''
                }
            }
            post {
                success {
                    script { reportEopEvent('stage_completed', env.STAGE_NAME, 'SUCCESS') }
                }
                failure {
                    script { reportEopEvent('stage_completed', env.STAGE_NAME, 'FAILED') }
                }
                aborted {
                    script { reportEopEvent('stage_completed', env.STAGE_NAME, 'SKIPPED') }
                }
            }
        }

        stage('Deploy to Ubuntu') {
            steps {
                script { reportEopEvent('stage_started', env.STAGE_NAME) }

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
NEXT_PUBLIC_API_URL=http://192.168.64.2:3001 npm run build
npm prune --omit=dev

echo "===== RESTARTING FRONTEND ====="
sudo systemctl restart eop-frontend
sleep 5

echo "===== VERIFYING BACKEND ====="
curl -fsS http://127.0.0.1:3001/api/health
echo

echo "===== VERIFYING FRONTEND ====="
curl -fsSI http://127.0.0.1:3000
echo

echo "===== DEPLOYMENT SUCCESSFUL ====="

REMOTE
                    '''
                }
            }
            post {
                success {
                    script { reportEopEvent('stage_completed', env.STAGE_NAME, 'SUCCESS') }
                }
                failure {
                    script { reportEopEvent('stage_completed', env.STAGE_NAME, 'FAILED') }
                }
                aborted {
                    script { reportEopEvent('stage_completed', env.STAGE_NAME, 'SKIPPED') }
                }
            }
        }
    }

    post {
        always {
            script {
                def result = currentBuild.currentResult ?: 'SUCCESS'
                def status = result == 'SUCCESS' ? 'SUCCESS' :
                             result == 'ABORTED' ? 'ABORTED' : 'FAILED'

                reportEopEvent('run_completed', '', status, "Jenkins result: ${result}")
            }
            echo 'EOP pipeline execution finished.'
        }
    }
}
