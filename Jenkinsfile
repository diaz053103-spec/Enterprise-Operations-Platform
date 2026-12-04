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
                        npm ci
                        npm run build
                    '''
                }
            }
        }

        stage('Validate Backend') {
            steps {
                dir('backend') {
                    sh '''
                        npm ci
                        node --check src/server.js

                        echo "Backend syntax validation passed."
                    '''
                }
            }
        }
    }

    post {
        success {
            echo 'EOP pipeline completed successfully!'
        }

        failure {
            echo 'EOP pipeline failed. Review the stage logs.'
        }

        always {
            echo 'EOP pipeline execution finished.'
        }
    }
}
