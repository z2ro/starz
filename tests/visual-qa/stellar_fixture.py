"""Explicit synthetic UI snapshots. Never persisted or presented as live gameplay evidence."""
from starz.persistent import stellar, stellar_custody
from starz.persistent.combat_rules import STELLAR_RULES
from starz.persistent.stargrave import repair_price


def stellar_fixture(populated, state, empire_id, now):
    planet_id=state['active_planet']['id']
    system_id='81000000-0000-4000-8000-000000000001'
    source_id='82000000-0000-4000-8000-000000000001'
    project_id='83000000-0000-4000-8000-000000000001'
    unit_id='84000000-0000-4000-8000-000000000001'
    wreck_id='84000000-0000-4000-8000-000000000002'
    bombarding_id='87000000-0000-4000-8000-000000000001'
    projects=[];modules=[];units=[]
    if populated:
        projects=[{'id':project_id,'project_id':project_id,'source_id':source_id,
            'status':'reserved','completed_phases':0,'x':2,'y':1,'phase_records':[],
            'stocks':{},'star_present':True}]
        modules=[{'id':f'85000000-0000-4000-8000-{index:012d}','kind':kind,'status':'ready',
            'origin_planet_id':planet_id,'current_planet_id':planet_id,'project_id':None,
            'fleet_id':None,'consumed_phase':None} for index,kind in enumerate(stellar.MODULE_KINDS,1)]
        units=[{'id':unit_id,'source_id':'82000000-0000-4000-8000-000000000002',
            'project_id':'83000000-0000-4000-8000-000000000002','system_id':system_id,
            'planet_id':planet_id,'state':'operational','stocks':{},'payload':{
                'profile':stellar.PROFILE,'original_owner_id':empire_id,
                'hp':STELLAR_RULES['structural_hp'],'shield':STELLAR_RULES['shield_capacity'],
                'subsystems':dict.fromkeys(stellar.MODULE_KINDS,STELLAR_RULES['subsystem_hp']),
                'energy':STELLAR_RULES['energy_capacity'],'energy_at':now}},
            {'id':wreck_id,'source_id':'82000000-0000-4000-8000-000000000003',
             'system_id':system_id,'planet_id':planet_id,'state':'sealed_wreck',
             'custodian_empire_id':empire_id,'custody_version':1,'stocks':{},
             'integrity':{'hp':0,'shield':0,'subsystems':dict.fromkeys(stellar.MODULE_KINDS,0),
                          'defeated_at':now-200000}}]
        # A bombardment under preparation, in the shape of `unit_views`: its owner may still cancel it.
        order_id='88000000-0000-4000-8000-000000000001'
        units.append({**units[0],'id':bombarding_id,'source_id':'82000000-0000-4000-8000-000000000004',
            'project_id':'83000000-0000-4000-8000-000000000004',
            'payload':{**units[0]['payload'],'energy':STELLAR_RULES['energy_capacity']-STELLAR_RULES['bombard_energy'],
                'active_order_id':order_id,'active_action':'bombard'},
            'cancellable':{'order_id':order_id,'target_planet_id':'40000000-0000-4000-8000-000000000001','until':now+7200}})
        # Two damaged ones in the shape of `repair_view`: one that can be repaired, and one under repair.
        full={'hp':STELLAR_RULES['structural_hp'],'shield':STELLAR_RULES['shield_capacity'],'subsystem':STELLAR_RULES['subsystem_hp']}
        units[0]['repair']=units[2]['repair']={'full':full,'cost':{'refined_alloy':0,'components':0},'seconds':1,
            'reason':'A Stargrave está inteira: não há o que consertar.'}
        broken={**units[0]['payload'],'hp':91234.5,'shield':0,'subsystems':{**dict.fromkeys(stellar.MODULE_KINDS,4321),'weapons':0}}
        # The third has nothing left but its hull, and has just begun the dearest repair.
        last={**units[0]['payload'],'hp':1,'shield':0,'subsystems':dict.fromkeys(stellar.MODULE_KINDS,0)}
        cost,seconds=repair_price(broken)
        for number,repair in ((2,{'seconds':seconds,'reason':None}),
                              (3,{'order_id':'88000000-0000-4000-8000-000000000002','planet_id':planet_id,'started_at':now-3600,'until':now+7200})):
            units.append({**units[0],'id':f'8{number+6}100000-0000-4000-8000-000000000001','source_id':f'82000000-0000-4000-8000-{number+8:012d}',
                'state':'damaged','payload':{**broken,**({'active_order_id':repair['order_id'],'active_action':'repair'} if number==3 else {})},
                'repair':{'full':full,'cost':cost,**repair}})
        cost,seconds=repair_price(last);order_id='88000000-0000-4000-8000-000000000003'
        units.append({**units[-1],'id':'8a100000-0000-4000-8000-000000000001','source_id':'82000000-0000-4000-8000-000000000012',
            'state':'incapacitated','payload':{**last,'active_order_id':order_id,'active_action':'repair'},
            'repair':{'full':full,'cost':cost,'order_id':order_id,'planet_id':planet_id,'started_at':now,'until':now+seconds}})
    for unit in units:
        unit['roles']={'operational_owner':unit['state'] in ('operational','damaged','incapacitated'),'historical_owner':True,
                       'custodian':unit['state']=='sealed_wreck','controller':True}
        unit['requires_server_validation']=True
    data={'projects':projects,'modules':modules,'units':units,'contacts':[],
        'profile':stellar.PROFILE,'experimental':True,'module_cargo':stellar.MODULE_CARGO,
        'module_cost':dict(stellar.MODULE_COST),'module_work':stellar.MODULE_WORK,
        'phase_seconds':stellar.PHASE_SECONDS,'phases':[{'phase':index,'module_kind':kind,'research':list(gates)}
            for index,(kind,gates) in enumerate(stellar.PHASES,1)]}
    custody={'units':units,'operations':([{'operation_id':'86000000-0000-4000-8000-000000000001',
        'unit_id':wreck_id,'kind':'claim','status':'completed','complete_at':now-60,
        'actor_id':empire_id,'recipient_id':None}] if populated else []),'profile':stellar_custody.PROFILE,'experimental':True,
        'stabilization_seconds':stellar_custody.STABILIZATION_SECONDS,
        'claim_seconds':stellar_custody.CLAIM_SECONDS,'rebuild_seconds':stellar_custody.REBUILD_SECONDS,
        'relic_seconds':stellar_custody.RELIC_SECONDS,'salvage_fraction':stellar_custody.SALVAGE_FRACTION}
    return data,custody
