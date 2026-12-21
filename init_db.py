"""Create or upgrade the database using Flask-Migrate (Alembic).

    python init_db.py

First run: creates ./migrations, generates the initial migration from models.py and applies it.
Later runs (after models.py changes in a new phase): generates an incremental migration and applies it.
Commit the ./migrations folder so the schema history travels with the code. Nothing here drops data.
"""
import os
from flask_migrate import init, migrate, upgrade
from app import app

with app.app_context():
    if not os.path.isdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), "migrations")):
        init()
    migrate(message="schema update")   # does nothing if the models already match the database
    upgrade()
print("Database is up to date:", app.config["SQLALCHEMY_DATABASE_URI"])
