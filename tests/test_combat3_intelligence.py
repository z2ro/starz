"""New observations use physical local EW; historical private reports are immutable."""
import copy
import unittest
from starz.data import DataValidationError
from starz.defenses import set_platform_mode, validate_defenses
from starz.persistent.intelligence import gather_intelligence, intel_view
import test_planetary_defense as fixtures


class ElectronicIntelligence(unittest.TestCase):
    def setUp(self):
        self.fixture=fixtures.DefenseRules();self.fixture.setUpClass()
        self.a,self.b=self.fixture.engine(),self.fixture.engine()
        self.a.state.universe['levels']={'sensor_array':2,'computing':2,'intelligence':5}
        self.b.state.universe['levels']={'sensor_array':3,'computing':3,'electronic_warfare':1}
        self.probes=[self.fixture.ship(self.a,'scout_hull')]

    def test_B12_new_observation_degraded_only_with_local_living_odyssey(self):
        original=gather_intelligence(self.a,self.b,self.probes,'ESPIONAGE')
        snapshot=copy.deepcopy(original)
        ship=self.fixture.ship(self.b,'odyssey_hull','emitter')
        observed=gather_intelligence(self.a,self.b,self.probes,'ESPIONAGE')
        self.assertEqual(observed['quality'],max(0,original['quality']-1))
        self.assertTrue(observed['interference']);self.assertEqual(original,snapshot)
        self.assertNotIn('source_ship_id',observed)
        self.b.state.universe['ship_health']={ship['id']:0}
        no_emitter=gather_intelligence(self.a,self.b,self.probes,'ESPIONAGE')
        self.assertFalse(no_emitter['interference']);self.assertEqual(no_emitter['quality'],original['quality'])

    def test_transit_remote_or_multiple_emitters_do_not_invent_protection(self):
        ship=self.fixture.ship(self.b,'odyssey_hull','emitter')
        first=gather_intelligence(self.a,self.b,self.probes,'RECON')
        second_ship=self.fixture.ship(self.b,'odyssey_hull','redundant')
        self.assertEqual(gather_intelligence(self.a,self.b,self.probes,'RECON')['quality'],first['quality'])
        self.b.state.fleets=[{'id':'outbound','ship_ids':[ship['id'],second_ship['id']],'status':'TRANSIT'}]
        self.assertFalse(gather_intelligence(self.a,self.b,self.probes,'RECON')['interference'])
        self.b.state.fleets[0].update(status='ARRIVED',x=0,y=0)
        self.b.state.universe['fleet_planets']={'outbound':'other-planet'}
        self.assertFalse(gather_intelligence(self.a,self.b,self.probes,'RECON')['interference'])

    def test_platform_mode_requires_owned_structure_technology_and_power(self):
        unit=self.fixture.unit(self.b,'orbital_platform')
        with self.assertRaises(DataValidationError):set_platform_mode(self.a,unit['id'],'interdiction')
        with self.assertRaisesRegex(DataValidationError,'Interdição'):set_platform_mode(self.b,unit['id'],'interdiction')
        self.b.state.universe['levels']['spatial_interdiction']=1
        self.b.state.districts['solar_field']=0
        with self.assertRaisesRegex(DataValidationError,'energia'):set_platform_mode(self.b,unit['id'],'interdiction')
        self.b.state.districts['solar_field']=100
        self.assertEqual(set_platform_mode(self.b,unit['id'],'interdiction')['mode'],'interdiction')
        validate_defenses(self.b.catalog,self.b.state)
        set_platform_mode(self.b,unit['id'],'defense')

    def test_stellar_observation_never_exposes_unrelated_homeworld(self):
        from types import SimpleNamespace
        self.a.state.universe['levels'].update(intelligence=50,sensor_array=50,computing=50)
        self.fixture.ship(self.b,'odyssey_hull','home-emitter')
        unit=SimpleNamespace(id='known-stellar-unit',state='operational',payload={'hp':5000,'shield':1000,'subsystems':{'weapons':1000}})
        report=gather_intelligence(self.a,self.b,self.probes,'ESPIONAGE',stellar_units=[unit],observation={'planet_id':self.a.state.planet_id,'planet_name':'Órbita observada','coordinates':[0,0,0]})
        self.assertEqual(report['quality'],3);self.assertFalse(report['interference'])
        self.assertEqual(report['stellar_units']['status'],'CONFIRMED')
        self.assertEqual(report['planet_id'],self.a.state.planet_id)
        for key in ('ships','defenses','stocks','ammunition','infrastructure','technology'):
            self.assertEqual(report[key],{'status':'UNKNOWN','value':None})

    def test_only_a_report_that_saw_the_ships_tells_the_player_of_interference(self):
        from types import SimpleNamespace
        levels,seen=self.a.state.universe['levels'],{}
        self.b.state.universe['levels']['counter_intelligence']=10
        self.fixture.ship(self.b,'odyssey_hull','emitter')
        for intelligence in range(0,60):
            levels['intelligence']=intelligence
            for warfare in (0,1):
                self.b.state.universe['levels']['electronic_warfare']=warfare
                stored=copy.deepcopy(gather_intelligence(self.a,self.b,self.probes,'ESPIONAGE'))
                view=intel_view(self.a.state,0)[0]
                self.assertEqual(stored['interference'],bool(warfare))
                self.assertEqual(self.a.state.universe['intelligence'][0],stored)
                self.assertEqual(view,{**stored,'status':'CURRENT','interference':stored['interference'] if stored['quality'] else None})
                seen.setdefault(stored['ships']['status'],set()).add((stored['interference'],view['interference']))
        same={(False,False),(True,True)}
        self.assertEqual(seen,{'UNKNOWN':{(False,None),(True,None)},'ESTIMATED':same,'CONFIRMED':same})
        # An observation of a Stargrave never says which ships are in the orbit.
        unit=SimpleNamespace(id='known-stellar-unit',state='operational',payload={'hp':5000})
        report=gather_intelligence(self.a,self.b,self.probes,'ESPIONAGE',stellar_units=[unit],
            observation={'planet_id':self.b.state.planet_id,'planet_name':'Órbita observada','coordinates':[0,0,0]})
        self.assertTrue(report['interference'])
        self.assertIsNone(intel_view(self.a.state,0)[0]['interference'])
